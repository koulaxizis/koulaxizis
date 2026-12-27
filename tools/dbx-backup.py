#!/usr/bin/env python3
"""Dropbox side of the weekly backups (standard library only).

Copied from the project backup routine (routines/backup-weekly/dbx.py) for the repos-backup
workflow (2027 plan Σ7, approved by Chris 2026-12-24); keep the two in step.
Credentials come only from the environment (repository secrets set by Chris, never in a file,
memory or message): DROPBOX_APP_KEY, DROPBOX_APP_SECRET, DROPBOX_REFRESH_TOKEN.
One Dropbox app for all of Chris's projects, "App folder" access: Dropbox/Apps/<app name>/<project>/slot-1..4.

  python3 -I dbx.py check                     # token works, prints free space
  python3 -I dbx.py upload <dir> <project> <1..4|auto>   (auto = empty or oldest slot)
                                              # uploads every file of <dir> to /<project>/slot-<slot>/,
                                              # MANIFEST.txt last, then removes files of that slot
                                              # that this run did not write; exit 1 on any failure
"""
import hashlib, json, os, ssl, sys, time, urllib.error, urllib.parse, urllib.request

SLOTS = 4  # Chris 2026-11-29: keep the last 4 backups
CHUNK = 128 * 1024 * 1024
SINGLE_MAX = 140 * 1024 * 1024
CA = "/root/.ccr/ca-bundle.crt"
CTX = ssl.create_default_context(cafile=CA if os.path.exists(CA) else None)
TOKEN = None


def http(url, data=None, headers=None, retries=4):
    for attempt in range(retries):
        req = urllib.request.Request(url, data=data, headers=headers or {}, method="POST")
        try:
            with urllib.request.urlopen(req, context=CTX, timeout=600) as r:
                body = r.read()
                return json.loads(body) if body else {}
        except urllib.error.HTTPError as e:
            text = e.read().decode("utf-8", "replace")[:300]
            if e.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(5 * (attempt + 1)); continue
            raise RuntimeError(f"HTTP {e.code} {url.split('/2/')[-1]}: {text}") from None
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if attempt < retries - 1:
                time.sleep(5 * (attempt + 1)); continue
            raise RuntimeError(f"network {url}: {e}") from None


def token():
    global TOKEN
    if TOKEN:
        return TOKEN
    need = ["DROPBOX_APP_KEY", "DROPBOX_APP_SECRET", "DROPBOX_REFRESH_TOKEN"]
    # Pasted secrets often carry a trailing newline or spaces; Dropbox then answers invalid_grant.
    env = {n: os.environ.get(n, "").strip() for n in need}
    missing = [n for n in need if not env[n]]
    if missing:
        sys.exit("missing environment variables: " + ", ".join(missing))
    body = urllib.parse.urlencode({
        "grant_type": "refresh_token", "refresh_token": env["DROPBOX_REFRESH_TOKEN"],
        "client_id": env["DROPBOX_APP_KEY"], "client_secret": env["DROPBOX_APP_SECRET"],
    }).encode()
    try:
        TOKEN = http("https://api.dropboxapi.com/oauth2/token", body,
                     {"Content-Type": "application/x-www-form-urlencoded"})["access_token"]
    except RuntimeError as e:
        if "invalid_grant" in str(e):
            sys.exit("Dropbox refused DROPBOX_REFRESH_TOKEN (invalid_grant): it is mistyped, revoked, "
                     "or was made with another app than DROPBOX_APP_KEY. Make a new one with this app.")
        if "invalid_client" in str(e):
            sys.exit("Dropbox refused DROPBOX_APP_KEY / DROPBOX_APP_SECRET (invalid_client).")
        raise
    return TOKEN


def rpc(name, args):
    return http("https://api.dropboxapi.com/2/" + name, json.dumps(args).encode(),
                {"Authorization": "Bearer " + token(), "Content-Type": "application/json"})


def content(name, args, data):
    return http("https://content.dropboxapi.com/2/" + name, data,
                {"Authorization": "Bearer " + token(), "Content-Type": "application/octet-stream",
                 "Dropbox-API-Arg": json.dumps(args, ensure_ascii=True)})


def dropbox_hash(path):
    blocks = []
    with open(path, "rb") as f:
        while True:
            b = f.read(4 * 1024 * 1024)
            if not b:
                break
            blocks.append(hashlib.sha256(b).digest())
    return hashlib.sha256(b"".join(blocks)).hexdigest()


def upload(local, remote):
    size = os.path.getsize(local)
    commit = {"path": remote, "mode": "overwrite", "mute": True}
    with open(local, "rb") as f:
        if size <= SINGLE_MAX:
            meta = content("files/upload", commit, f.read())
        else:
            sid = content("files/upload_session/start", {"close": False}, f.read(CHUNK))["session_id"]
            offset = f.tell()
            while size - offset > CHUNK:
                content("files/upload_session/append_v2",
                        {"cursor": {"session_id": sid, "offset": offset}, "close": False}, f.read(CHUNK))
                offset = f.tell()
            meta = content("files/upload_session/finish",
                           {"cursor": {"session_id": sid, "offset": offset}, "commit": commit}, f.read())
    if meta.get("content_hash") != dropbox_hash(local):
        raise RuntimeError(f"hash mismatch after upload of {os.path.basename(local)}")
    return meta


def list_names(folder):
    try:
        res = rpc("files/list_folder", {"path": folder})
    except RuntimeError as e:
        if "not_found" in str(e):
            return []
        raise
    names = [e["name"] for e in res["entries"]]
    while res.get("has_more"):
        res = rpc("files/list_folder/continue", {"cursor": res["cursor"]})
        names += [e["name"] for e in res["entries"]]
    return names


def cmd_check():
    acct = http(
        "https://api.dropboxapi.com/2/users/get_space_usage", b"null",
        {"Authorization": "Bearer " + token(), "Content-Type": "application/json"})
    used = acct.get("used", 0)
    alloc = acct.get("allocation", {}).get("allocated", 0)
    print(f"ok: used {used/1e9:.1f} GB of {alloc/1e9:.1f} GB, free {(alloc-used)/1e9:.1f} GB")


def pick_slot(project):
    """auto: the first slot without a MANIFEST.txt, else the first whose MANIFEST.txt says IN PROGRESS
    (a run stopped while writing it: incomplete, Chris 2026-12-13), else the one whose MANIFEST.txt is oldest."""
    ages, sizes = {}, {}
    for k in range(1, SLOTS + 1):
        try:
            m = rpc("files/get_metadata", {"path": f"/{project}/slot-{k}/MANIFEST.txt"})
            ages[k] = m.get("server_modified", ""); sizes[k] = m.get("size", 0)
        except RuntimeError as e:
            if "not_found" in str(e):
                return k
            raise
    for k in sorted(ages):
        if sizes[k] < 400 and slot_in_progress(project, k):  # the marker is ~110 bytes, a manifest more
            return k
    return min(ages, key=ages.get)


def slot_in_progress(project, k):
    req = urllib.request.Request(
        "https://content.dropboxapi.com/2/files/download", method="POST",
        headers={"Authorization": "Bearer " + token(),
                 "Dropbox-API-Arg": json.dumps({"path": f"/{project}/slot-{k}/MANIFEST.txt"})})
    with urllib.request.urlopen(req, context=CTX, timeout=120) as r:
        return r.read(64).startswith(b"IN PROGRESS")


def cmd_upload(src, project, slot):
    if slot == "auto":
        slot = pick_slot(project)
    folder = f"/{project}/slot-{slot}"
    files = sorted(n for n in os.listdir(src) if os.path.isfile(os.path.join(src, n)))
    order = [n for n in files if n != "MANIFEST.txt"] + (["MANIFEST.txt"] if "MANIFEST.txt" in files else [])
    marker = os.path.join(src, ".in-progress")
    with open(marker, "w") as fh:
        fh.write(f"IN PROGRESS since {time.strftime('%Y-%m-%dT%H:%MZ', time.gmtime())}: "
                 "this slot is being rewritten and is not complete.\n")
    failures, total = [], 0
    upload(marker, folder + "/MANIFEST.txt")
    for n in order:
        p = os.path.join(src, n)
        try:
            t = time.time(); upload(p, f"{folder}/{n}"); total += os.path.getsize(p)
            print(f"uploaded {n} {os.path.getsize(p)/1e6:.0f} MB in {time.time()-t:.0f}s", flush=True)
        except Exception as e:  # keep going with the other files
            failures.append(f"{n}: {e}"); print(f"FAIL {n}: {e}", flush=True)
    if not failures:
        for old in set(list_names(folder)) - set(order):
            rpc("files/delete_v2", {"path": f"{folder}/{old}"}); print(f"removed old {old}")
    readme = os.path.join(src, "README.txt")
    if os.path.exists(readme):
        upload(readme, f"/{project}/README.txt")
    print(json.dumps({"slot": slot, "bytes": total, "files": len(order), "failures": failures}))
    return 1 if failures else 0


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] == "check":
        cmd_check()
    elif len(sys.argv) == 5 and sys.argv[1] == "upload":
        sys.exit(cmd_upload(sys.argv[2], sys.argv[3], sys.argv[4]))
    else:
        sys.exit(__doc__)
