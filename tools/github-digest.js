// tools/github-digest.js
// One cheap GitHub digest for the Claude routines, made without any AI model
// (token proposals 7-9, approved by Chris 2026-12-21).
//
// Every run it reads, for every repository of koulaxizis:
// - new issues and new issue comments written by other people (not koulaxizis,
//   not bots, not comments that carry the Claude Code footer);
// - the head commit of the default branch, the newest releases, stars, forks,
//   homepage and push time of the project repositories.
// It writes all of it as JSON into one open issue labelled "github-digest" in
// this repository, and adds a comment when new issues or comments appeared, so
// the owner gets a GitHub notification. The three-day issues routine, the daily
// updates routine and the weekly stats routine read that issue first and stop
// early when nothing changed.
//
// Privacy: this repository is public. Private repositories appear only as a
// name and a count, never with titles, authors, links or text.
//
// Token: DIGEST_TOKEN (a fine-grained, read-only token for all of koulaxizis's
// repositories: Metadata, Issues and Contents read) when it is set, so private
// repositories are covered too; otherwise the workflow's GITHUB_TOKEN, which
// reads public repositories only (the digest then says so).
//
// Extra jobs other projects asked for through the shared inbox (2026-12-22, each
// approved by Chris in its own project), written to a SECOND issue labelled
// "github-digest-ext" so each issue body stays under GitHub's size limit:
// - upstream releases of the libraries the projects build on (UPSTREAM below);
// - new entries of public changelogs (CHANGELOGS below);
// - once a month (days 1-3, Athens), a short Groq note per public web page (PAGES);
// - once a day, a public blog feed and a public site check (FEEDS, SITES).
// Wake on change (2027 plan Σ1, approved by Chris 2026-12-24): once a day, in the first run
// from 19:00 Athens on, when the updates fingerprint (public repo pushes, releases, new issues,
// external feeds and changelogs) differs from the one last sent, the run fires the updates
// routine through its API trigger with the list of what changed. Needs the secret
// UPDATES_ROUTINE_TOKEN and the variable UPDATES_ROUTINE_ID (trig_…), both set by Chris;
// without them nothing is sent. The routine's own schedule keeps running in parallel.
// No dependencies; needs Node 18+ (global fetch). Run: node tools/github-digest.js
// (DRY_RUN=1 prints the digest and writes nothing).

const OWNER = 'koulaxizis';
const LABEL = 'github-digest';
const TITLE = 'Σύνοψη GitHub για τις ρουτίνες (αυτόματη)';
const EXT_LABEL = 'github-digest-ext';
const EXT_TITLE = 'Σύνοψη εξωτερικών πηγών για τις ρουτίνες (αυτόματη)';
// Every public, non-archived repository is tracked (head commit, releases, failed
// workflow runs): orOS, NULL JSFX, Noxpress and Soffitta asked for theirs (2026-12-22).
const RELEASES_KEPT = 5;

// Public upstream sources (NULL JSFX Π2 and Waymark P2, 2026-12-22).
const UPSTREAM = [
    { name: 'DPF', for: 'NULL JSFX', repo: 'DISTRHO/DPF', head: true },
    { name: 'CLAP', for: 'NULL JSFX', repo: 'free-audio/clap' },
    { name: 'VST3 SDK', for: 'NULL JSFX', repo: 'steinbergmedia/vst3sdk' },
    { name: 'Tauri', for: 'NULL JSFX', repo: 'tauri-apps/tauri' },
    { name: 'pion/webrtc', for: 'Waymark', repo: 'pion/webrtc' },
    { name: 'Wails', for: 'Waymark', repo: 'wailsapp/wails' },
    { name: 'pdf.js', for: 'Waymark', repo: 'mozilla/pdf.js' },
    { name: 'wrangler', for: 'Waymark', repo: 'cloudflare/workers-sdk', tagPrefix: 'wrangler@' },
    { name: 'Go', for: 'Waymark', goTags: true },
    { name: 'Android Gradle Plugin', for: 'Waymark', maven: 'https://dl.google.com/android/maven2/com/android/tools/build/gradle/maven-metadata.xml' },
    { name: 'REAPER', for: 'NULL JSFX', whatsnew: 'https://www.reaper.fm/whatsnew.txt' },
];

// Public changelogs whose new entries get a note (orOS ask 2026-12-22; NULL JSFX Part X
// is the daily updates routine's own source). heading = how an entry starts.
const CHANGELOGS = [
    { key: 'oros-bible-xii', for: 'orOS', url: 'https://raw.githubusercontent.com/koulaxizis/oros/main/OROS_BIBLE.md', part: /^#{1,3} .*Part XII\b.*$/m, heading: /^### .+$/gm },
    { key: 'null-jsfx-bible-x', for: 'NULL JSFX', url: 'https://raw.githubusercontent.com/koulaxizis/null-jsfx/main/NULL_JSFX_BIBLE.md', part: /^#{1,3} .*Part X\b.*$/m, heading: /^### .+$/gm },
];

// Public pages for Γλαρόλυκοι's monthly grants and fairs run (P2, 2026-12-22): one Groq note
// a month, ready by the 3rd.
const PAGES = [
    'https://thessalonikibookfair.gr/en/registration-information/',
    'https://www.comicdom-con.gr/applications/',
    'https://patraschildrensbookfair.elivip.gr/en/',
    'https://athensartbookfair.gr/faq/',
    'https://www.snfcc.org/open-call-makers-market-sto-kpisn-2026/',
    'https://www.vinyl-market.gr/events/',
    'https://www.pned.gr/',
    'https://thecomiccon.gr/',
];

// Lexifly (lexifly-20261222-1): tier 0, no model, once a day.
const FEEDS = [{ key: 'lexifly-blog', for: 'Lexifly', url: 'https://gantzoudisc.blogspot.com/feeds/posts/default?alt=rss&max-results=25' }];
const SITES = [{ key: 'lexifly.gr', for: 'Lexifly', host: 'lexifly.gr' }];
const KEEP_DAYS = 10; // items stay in the digest this long, so a missed routine run still sees them
const FOOTER = /Generated by \[?Claude Code/i;

const HERE = process.env.GITHUB_REPOSITORY; // owner/name of this repository
const OWN_TOKEN = process.env.DIGEST_TOKEN || '';
const TOKEN = OWN_TOKEN || process.env.GITHUB_TOKEN || '';
const WRITE_TOKEN = process.env.GITHUB_TOKEN || TOKEN; // the digest issue is written with the workflow token

// Free-model trial (token proposal 12, Chris's card 2026-12-21: «Ναι, Cloudflare Workers AI»,
// two weeks). Only when both secrets exist. Public data only: new release notes of public
// repositories and new public issues. The notes are internal hints for the routines,
// never published text; Cloudflare does not train on Workers AI content.
const CF_TOKEN = process.env.CF_AI_TOKEN || '';
const CF_ACCOUNT = process.env.CF_ACCOUNT_ID || '';
const CF_MODEL = process.env.CF_AI_MODEL || '@cf/google/gemma-4-26b-a4b-it';
const AI_MAX_CALLS = 12; // per run, far under the free 10,000 neurons a day

// Groq (the inference company, not xAI's Grok) runs the same jobs in parallel during the
// trial, so the two notes can be compared (Chris 2026-12-21). Free tier, no card.
const GROQ_KEY = process.env.GROQ_API_KEY || '';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';

const WAKE_TOKEN = process.env.UPDATES_ROUTINE_TOKEN || '';
const WAKE_ID = process.env.UPDATES_ROUTINE_ID || '';
const WAKE_FROM_HOUR = 19; // Athens

function athensDay(d) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
        .formatToParts(d).reduce((o, p) => ({ ...o, [p.type]: p.value }), {});
    return { day: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

// What the updates routine reads, as short lines: one per thing that can change.
function updatesMarks(repos, sources, items, ext) {
    const marks = [];
    for (const [name, r] of Object.entries(repos)) marks.push(`push ${name} ${r.pushed_at}`);
    for (const [name, src] of Object.entries(sources)) for (const rel of src.releases) marks.push(`release ${name} ${rel.tag}`);
    for (const x of items) if (!x.private && x.kind === 'issue') marks.push(`issue ${x.repo}#${x.number}`);
    for (const f of ext.feeds || []) marks.push(`feed ${f.key} ${f.hash}`);
    for (const [key, c] of Object.entries(ext.changelogs || {})) marks.push(`changelog ${key} ${(c.seen || []).length} ${(c.seen || []).slice(-1)[0] || ''}`);
    return marks.sort();
}

// Σ1: fire the updates routine once a day when something changed since the last fire.
// Returns the new wake state (unchanged when nothing was sent).
async function wakeUpdates(prevWake, marks, now, errors) {
    const wake = { ...(prevWake || {}) };
    if (!WAKE_TOKEN || !WAKE_ID) return wake;
    const { day, hour } = athensDay(now);
    if (hour < WAKE_FROM_HOUR || wake.day === day) return wake;
    const fp = hash(marks.join('\n'));
    if (wake.fp === fp) return wake;
    const short = (m) => hash(m).slice(0, 10);
    const before = new Set(wake.seen || []);
    const changed = marks.filter((m) => !before.has(short(m)));
    const text = [
        'GitHub digest (Σ1): changes since the last wake. Read the digest issue for details.',
        ...changed.slice(0, 200).map((m) => `- ${m}`),
    ].join('\n').slice(0, 60000);
    try {
        const res = await fetch(`https://api.anthropic.com/v1/claude_code/routines/${encodeURIComponent(WAKE_ID)}/fire`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${WAKE_TOKEN}`, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'experimental-cc-routine-2026-04-01', 'Content-Type': 'application/json' },
            body: JSON.stringify({ text }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        console.log(`updates routine woken: ${changed.length} change(s)`);
        return { day, fp, seen: marks.map(short), at: now.toISOString(), changes: changed.length };
    } catch (e) {
        errors.push(`wake updates routine: ${e.message}`); // never the token or the address
        return wake;
    }
}

function firstLine(out) {
    return quiet(String(out || '').split('\n').find((l) => l.trim()) || '').slice(0, 200);
}

async function askCloudflare(system, text) {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${CF_ACCOUNT}/ai/run/${CF_MODEL}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${CF_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: [{ role: 'system', content: system }, { role: 'user', content: text }], max_tokens: 80 }),
    });
    if (!res.ok) throw new Error(`Workers AI: HTTP ${res.status}`);
    const data = await res.json();
    const r = data && data.result;
    return firstLine(r && (r.response || (r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content)));
}

async function askGroq(system, text, lines = 1) {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${GROQ_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: GROQ_MODEL, messages: [{ role: 'system', content: system }, { role: 'user', content: text }], max_tokens: 300 }),
    });
    if (!res.ok) throw new Error(`Groq: HTTP ${res.status}`);
    const data = await res.json();
    const out = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
    if (lines === 1) return firstLine(out);
    return String(out || '').split('\n').map((l) => quiet(l).trim()).filter(Boolean).slice(0, lines).join(' / ').slice(0, 900);
}

const UPSTREAM_NOTE = 'You write one internal note for the maintainer of software that depends on this library. Read its release notes and answer in ONE line of English: "VISIBLE: yes|no - <at most 25 words: what changes; say SECURITY or BREAKING when it is>". "VISIBLE: no" when nothing would affect a project using it.';
const PAGE_NOTE = 'You read a public web page about a book fair, comic convention, market or grant, for a small Greek publisher. Answer in at most 5 short lines of English: is there an open call or a new event, its dates and deadline, how to apply, and what changed compared with the previous note (given first; "none" if there is none). Write "no call found" when the page has none.';
const RELEASE_NOTE = 'You write one internal note for a website editor. Read these release notes of a free software project and answer in ONE line of English: "VISIBLE: yes|no - <at most 20 words on what a user or website visitor would notice>". Answer "VISIBLE: no" for fixes of tests, CI, docs, version bumps or internal changes.';
const ISSUE_NOTE = 'You sort GitHub issues. Answer in ONE line: "LABEL: bug|request|question|spam|other; LANG: <ISO 639-1 code of the issue text>".';

async function api(path, { token = TOKEN, method = 'GET', body } = {}) {
    const res = await fetch(`https://api.github.com${path}`, {
        method,
        headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'koulaxizis-github-digest',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404 || res.status === 409) return null; // missing, or an empty repository
    if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status}`);
    return res.status === 204 ? null : res.json();
}

async function paged(path, limit = 10) {
    const out = [];
    for (let page = 1; page <= limit; page++) {
        const sep = path.includes('?') ? '&' : '?';
        const items = await api(`${path}${sep}per_page=100&page=${page}`);
        if (!items || !items.length) break;
        out.push(...items);
        if (items.length < 100) break;
    }
    return out;
}

async function fetchText(url, { timeout = 20000 } = {}) {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (koulaxizis-digest)' }, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.text();
}

function plainText(html) {
    return String(html)
        .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#?\w+;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function hash(text) {
    return require('crypto').createHash('sha256').update(text).digest('hex').slice(0, 16);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function fromOthers(user, body) {
    if (!user) return false;
    if (user.login === OWNER || user.type === 'Bot' || /\[bot\]$/.test(user.login)) return false;
    return !FOOTER.test(body || '');
}

// Text from other people never pings anyone and never breaks the JSON block.
function quiet(text) {
    return String(text || '').replace(/@/g, '@\u200b').replace(/`/g, "'").slice(0, 200);
}

async function listRepos() {
    const path = OWN_TOKEN ? '/user/repos?affiliation=owner' : `/users/${OWNER}/repos?type=owner`;
    const repos = await paged(path);
    return repos.filter((r) => r.owner && r.owner.login === OWNER && !r.fork);
}

async function findDigestIssue(label = LABEL) {
    const open = await api(`/repos/${HERE}/issues?labels=${label}&state=open&per_page=5`, { token: WRITE_TOKEN });
    return (open || []).find((i) => !i.pull_request) || null;
}

function readState(issue) {
    const m = issue && issue.body && issue.body.match(/```json\n([\s\S]*?)\n```/);
    if (!m) return null;
    try { return JSON.parse(m[1]); } catch { return null; }
}

const BODY_LIMIT = 65000; // GitHub's limit for an issue body is 65,536 characters

function makeBody(intro, data) {
    let json = JSON.stringify(data);
    // Keep under the limit: drop the oldest notes and items first, never the newest.
    for (const list of ['ai_notes', 'items', 'feeds']) {
        while (json.length > BODY_LIMIT - intro.length - 20 && Array.isArray(data[list]) && data[list].length > 5) {
            data[list].pop();
            json = JSON.stringify(data);
        }
    }
    return `${intro}\n\n\`\`\`json\n${json}\n\`\`\``;
}

async function writeIssue(issue, label, title, body) {
    if (issue) {
        await api(`/repos/${HERE}/issues/${issue.number}`, { token: WRITE_TOKEN, method: 'PATCH', body: { body } });
        return issue.number;
    }
    await api(`/repos/${HERE}/labels`, { token: WRITE_TOKEN, method: 'POST',
        body: { name: label, color: '5319E7', description: 'Automatic digest for the Claude routines' } })
        .catch(() => null); // the label may exist already
    const created = await api(`/repos/${HERE}/issues`, { token: WRITE_TOKEN, method: 'POST', body: { title, body, labels: [label] } });
    return created.number;
}

// Upstream releases, public changelogs, feeds and sites. Returns the new ext state plus
// `jobs` (free-model notes to make), which main() removes before writing.
async function collectExternal(prev, now, errors) {
    const ext = { checked_utc: now.toISOString(), upstream: {}, changelogs: {}, pages: prev.pages || {}, feeds: [], sites: prev.sites || {}, jobs: [] };
    const keepFrom = new Date(now - KEEP_DAYS * 864e5);

    for (const u of UPSTREAM) {
        const before = (prev.upstream || {})[u.name] || {};
        const out = { for: u.for };
        try {
            if (u.repo) {
                const rels = ((await api(`/repos/${u.repo}/releases?per_page=${u.tagPrefix ? 30 : 5}`)) || [])
                    .filter((x) => !x.draft && (!u.tagPrefix || x.tag_name.startsWith(u.tagPrefix))).slice(0, 3);
                out.releases = rels.map((x) => ({ tag: x.tag_name, prerelease: x.prerelease, published_at: x.published_at, url: x.html_url }));
                for (const x of rels) {
                    if (x.published_at && new Date(x.published_at) >= keepFrom) {
                        ext.jobs.push({ key: `upstream:${u.name}:${x.tag_name}`, for: u.for, at: x.published_at, system: UPSTREAM_NOTE,
                            text: `${u.name} ${x.tag_name}\n\n${String(x.body || '').slice(0, 4000)}` });
                    }
                }
                if (u.head) {
                    const repo = await api(`/repos/${u.repo}`);
                    const head = repo && await api(`/repos/${u.repo}/commits/${repo.default_branch}`);
                    if (head) { out.head_sha = head.sha; out.head_date = head.commit.committer.date; }
                }
            } else if (u.goTags) {
                const tags = (await api('/repos/golang/go/tags?per_page=100')) || [];
                const rel = tags.map((t) => t.name).filter((n) => /^go\d+\.\d+(\.\d+)?$/.test(n));
                out.latest = rel[0] || before.latest || null; // the API lists newest first
                out.notes_url = 'https://go.dev/doc/devel/release';
            } else if (u.maven) {
                const xml = await fetchText(u.maven);
                const m = xml.match(/<release>([^<]+)<\/release>/) || xml.match(/<latest>([^<]+)<\/latest>/);
                out.latest = m ? m[1] : before.latest || null;
                out.notes_url = 'https://developer.android.com/build/releases/gradle-plugin';
            } else if (u.whatsnew) {
                const txt = await fetchText(u.whatsnew);
                const parts = txt.split(/\n(?=v\d+\.\d+)/);
                const newest = (parts[0].startsWith('v') ? parts[0] : parts[1] || '').trim();
                out.latest = (newest.match(/^v[\d.]+\S*/) || [null])[0];
                out.notes_url = u.whatsnew;
                if (out.latest && out.latest !== before.latest && before.latest) {
                    ext.jobs.push({ key: `upstream:${u.name}:${out.latest}`, for: u.for, at: now.toISOString(), system: UPSTREAM_NOTE, text: newest.slice(0, 4000) });
                }
            }
            if (out.latest !== undefined) out.changed = Boolean(before.latest && out.latest && before.latest !== out.latest);
        } catch (e) {
            errors.push(`upstream ${u.name}: ${e.message}`);
            Object.assign(out, before);
        }
        ext.upstream[u.name] = out;
    }

    for (const c of CHANGELOGS) {
        const before = (prev.changelogs || {})[c.key] || null;
        try {
            const md = await fetchText(c.url, { timeout: 40000 });
            const start = md.search(c.part);
            if (start < 0) throw new Error('part heading not found');
            const rest = md.slice(start);
            const firstEnd = rest.indexOf('\n') + 1;
            const next = rest.slice(firstEnd).search(/^#{1,2} /m); // the next Part (or top heading) ends it
            const section = next >= 0 ? rest.slice(0, firstEnd + next) : rest;
            const heads = [...section.matchAll(c.heading)].map((m) => ({ title: m[0].replace(/^#+\s*/, '').slice(0, 160), index: m.index }));
            const short = (t) => hash(t).slice(0, 8);
            const seen = new Set(before ? before.seen : heads.map((h) => short(h.title))); // first run: everything counts as seen
            const pending = new Set(before ? before.pending || [] : []);
            for (const h of heads) if (!seen.has(short(h.title))) pending.add(h.title);
            for (const h of heads) {
                if (!pending.has(h.title)) continue;
                const i = heads.indexOf(h);
                const end = i + 1 < heads.length ? heads[i + 1].index : section.length;
                ext.jobs.push({ key: `changelog:${c.key}:${hash(h.title)}`, for: c.for, at: now.toISOString(), system: RELEASE_NOTE,
                    text: section.slice(h.index, end).slice(0, 4000) });
            }
            const fresh = heads.filter((h) => !seen.has(short(h.title))).map((h) => ({ title: h.title, first_seen: now.toISOString() }));
            ext.changelogs[c.key] = {
                for: c.for,
                seen: heads.map((h) => short(h.title)).slice(-2000), // short hashes of every entry heading
                pending: [...pending].slice(-20), // entries still without a note (cleared once noted)
                // Entries first seen in the last KEEP_DAYS days, newest first: what other projects read.
                new_entries: [...fresh, ...((before && before.new_entries) || []).filter((e) => typeof e === 'object' && new Date(e.first_seen) >= new Date(now - KEEP_DAYS * 864e5))].slice(0, 40),
            };
        } catch (e) {
            errors.push(`changelog ${c.key}: ${e.message}`);
            if (before) ext.changelogs[c.key] = before;
        }
    }

    for (const f of FEEDS) {
        try {
            const xml = await fetchText(f.url);
            const entries = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 10).map((m) => ({
                title: quiet(plainText((m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '')),
                date: ((m[1].match(/<pubDate>([^<]+)<\/pubDate>/) || [])[1] || '').trim(),
                url: ((m[1].match(/<link>([^<]+)<\/link>/) || [])[1] || '').trim(),
            }));
            const before = ((prev.feeds || []).find((x) => x.key === f.key) || {});
            const h = hash(entries.map((x) => x.url + x.title).join('|'));
            ext.feeds.push({ key: f.key, for: f.for, entries, hash: h, changed: Boolean(before.hash && before.hash !== h) });
        } catch (e) {
            errors.push(`feed ${f.key}: ${e.message}`);
        }
    }

    const today = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Athens' })).toISOString().slice(0, 10);
    for (const site of SITES) {
        const before = ext.sites[site.key] || {};
        if (before.date === today) continue; // once a day is enough
        try {
            ext.sites[site.key] = { for: site.for, date: today, ...(await checkSite(site.host)) };
        } catch (e) {
            errors.push(`site ${site.key}: ${e.message}`);
        }
    }
    return ext;
}

async function checkSite(host) {
    const home = `https://${host}/`;
    const res = await fetch(home, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (koulaxizis-digest)' }, signal: AbortSignal.timeout(20000) });
    const html = res.ok ? await res.text() : '';
    const tlsExpiry = await new Promise((resolve) => {
        const sock = require('tls').connect(443, host, { servername: host }, () => {
            const cert = sock.getPeerCertificate();
            sock.end();
            resolve(cert && cert.valid_to ? new Date(cert.valid_to).toISOString().slice(0, 10) : null);
        });
        sock.setTimeout(15000, () => { sock.destroy(); resolve(null); });
        sock.on('error', () => resolve(null));
    });
    const links = [...new Set([...html.matchAll(/href="([^"#]+)"/g)].map((m) => {
        try { return new URL(m[1], home).href; } catch { return null; }
    }).filter((u) => u && /^https?:/.test(u)))].slice(0, 80);
    // A link is broken only on a real answer (404, 410, 5xx after a retry). No answer at all
    // (timeout, refused connection) or 429 is a host that is slow or limits bots, not a
    // missing page: it is retried once, slowly, and if it still does not answer it goes to
    // no_response, so real 404s stay visible (Lexifly 23/12: 10 blog links "status 0" that
    // answered 200 the next day).
    const ua = { 'User-Agent': 'Mozilla/5.0 (koulaxizis-digest)' };
    const probe = async (u, timeout) => {
        try {
            const r = await fetch(u, { redirect: 'follow', headers: ua, signal: AbortSignal.timeout(timeout) });
            return r.status;
        } catch (e) {
            return 0;
        }
    };
    const unsure = (st) => st === 0 || st === 429 || st >= 500;
    const broken = [];
    const noResponse = [];
    const again = [];
    for (let i = 0; i < links.length; i += 5) {
        await Promise.all(links.slice(i, i + 5).map(async (u) => {
            const st = await probe(u, 15000);
            if (st === 404 || st === 410) broken.push({ url: u, status: st });
            else if (unsure(st)) again.push({ u, first: st });
        }));
    }
    if (again.length) await sleep(30000);
    // At most 10 slow retries (about 4 minutes in the worst case, the job has 20); the rest count as no answer.
    again.slice(10).forEach(({ u, first }) => (first >= 500 && first !== 0 ? broken : noResponse).push({ url: u, status: first }));
    for (const { u } of again.slice(0, 10)) {
        const st = await probe(u, 20000);
        if (st === 404 || st === 410 || st >= 500) broken.push({ url: u, status: st });
        else if (st === 0 || st === 429) noResponse.push({ url: u, status: st });
        await sleep(2000);
    }
    return { status: res.status, tls_expiry: tlsExpiry, links_checked: links.length, broken, no_response: noResponse };
}

// Monthly Groq notes for PAGES, days 1-3 Athens, one page per call, spaced for the
// free tier's tokens-per-minute limit.
// Tier 0 notes (Chris 2026-12-22: prefer no outside model when rules do the job): flags
// found by plain rules in public text, so a routine reads the full text only when a flag
// asks for it. Always on; the free models, when their keys are set, are only compared.
const FLAG_WORDS = [
    ['security', /\b(security|vulnerab\w*|exploit\w*|xss|csrf|rce)\b/i],
    ['cve', /\bCVE-\d{4}-\d+\b|\bGHSA-[\w-]+\b/i],
    ['breaking', /\bbreaking\b|\bincompatib\w*|\bBREAKING CHANGE/i],
    ['deprecated', /\bdeprecat\w*/i],
    ['removed', /\b(removed|drop(ped|s)? support)\b/i],
    ['fix', /\b(fix(es|ed)?|bug ?fix\w*)\b/i],
    ['beta', /\b(beta|alpha|rc\d*|pre-?release)\b/i],
];
const ISSUE_WORDS = [
    ['bug', /\b(bug|crash\w*|error|fails?|broken|doesn'?t work|not working)\b|σφάλμα|δεν λειτουργ|κόλλησ|χαλασ/i],
    ['request', /\b(feature|request|please add|would be (nice|great)|suggest\w*)\b|πρόταση|θα ήθελα|προσθήκη/i],
    ['question', /\?\s*$|\b(how (do|can|to)|is it possible)\b|πώς|μπορώ να/im],
    ['spam', /\b(casino|crypto|loan|viagra|seo services|backlinks?)\b/i],
];
function semverBump(tag, older) {
    const v = (t) => (String(t || '').match(/(\d+)\.(\d+)(?:\.(\d+))?/) || []).slice(1).map((x) => Number(x || 0));
    const a = v(tag); const b = v(older);
    if (a.length < 2 || b.length < 2) return null;
    if (a[0] !== b[0]) return 'major';
    if (a[1] !== b[1]) return 'minor';
    return a[2] !== b[2] ? 'patch' : null;
}
function ruleNote(job) {
    const text = String(job.text || '');
    const words = job.system === ISSUE_NOTE ? ISSUE_WORDS : FLAG_WORDS;
    const flags = words.filter(([, re]) => re.test(text)).map(([name]) => name);
    const greek = (text.match(/[\u0370-\u03ff\u1f00-\u1fff]/g) || []).length;
    const latin = (text.match(/[A-Za-z]/g) || []).length;
    const note = { flags, lang: greek > latin / 3 ? 'el' : 'en', chars: text.length };
    if (job.bump) note.bump = job.bump;
    return note;
}

async function pageNotes(ext, prev, now, errors) {
    const athens = new Date(now.toLocaleString('en-US', { timeZone: 'Europe/Athens' }));
    if (athens.getDate() > 3) return;
    const month = athens.toISOString().slice(0, 7);
    let first = true;
    for (const url of PAGES) {
        const before = (prev.pages || {})[url] || {};
        if (before.month === month) continue;
        try {
            const text = plainText(await fetchText(url)).slice(0, 8000);
            const dates = [...new Set(text.match(/\b\d{1,2}[./]\d{1,2}[./](?:20)?\d{2}\b|\b\d{1,2}\s+(?:Ιαν|Φεβ|Μαρ|Απρ|Μαΐ|Μαι|Ιουν|Ιουλ|Αυγ|Σεπ|Οκτ|Νοε|Δεκ|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[\p{L}]*\.?\s+20\d{2}\b/giu) || [])].slice(0, 12);
            const page = { for: 'Γλαρόλυκοι', month, hash: hash(text), changed: Boolean(before.hash && before.hash !== hash(text)), dates };
            if (GROQ_KEY) {
                if (!first) await sleep(20000);
                page.note = await askGroq(PAGE_NOTE, `Previous note (${before.month || 'none'}): ${before.note || 'none'}\n\nPage ${url}:\n${text}`, 5);
            }
            first = false;
            ext.pages[url] = page;
        } catch (e) {
            errors.push(`page ${url}: ${e.message}`);
        }
    }
}

async function main() {
    if (!HERE) throw new Error('GITHUB_REPOSITORY is not set');
    const now = new Date();
    const issue = await findDigestIssue();
    const prev = readState(issue) || {};
    const prevChecked = prev.checked_utc ? new Date(prev.checked_utc) : new Date(now - 4 * 864e5);
    const since = new Date(prevChecked - 3600e3).toISOString(); // one hour of overlap
    const keepFrom = new Date(now - KEEP_DAYS * 864e5);

    const repos = await listRepos();
    const fresh = [];
    const errors = [];
    const repoInfo = {};

    for (const r of repos) {
        const name = r.name;
        const info = {
            private: r.private,
            archived: r.archived,
            has_issues: r.has_issues,
            pushed_at: r.pushed_at,
        };
        if (!r.private) {
            Object.assign(info, {
                stars: r.stargazers_count,
                forks: r.forks_count,
                homepage: r.homepage || '',
                description: quiet(r.description),
                default_branch: r.default_branch,
            });
        }
        repoInfo[name] = info;
        if (!r.has_issues || r.archived) continue;
        try {
            const issues = await paged(`/repos/${OWNER}/${name}/issues?state=all&since=${since}`);
            for (const i of issues) {
                if (i.pull_request || !fromOthers(i.user, i.body)) continue;
                if (new Date(i.created_at) <= prevChecked) continue;
                fresh.push({ repo: name, private: r.private, kind: 'issue', number: i.number,
                    at: i.created_at, title: quiet(i.title), author: i.user.login, url: i.html_url,
                    text: r.private ? '' : `${i.title}\n\n${String(i.body || '').slice(0, 3000)}` });
            }
            const comments = await paged(`/repos/${OWNER}/${name}/issues/comments?since=${since}`);
            for (const c of comments) {
                if (!fromOthers(c.user, c.body)) continue;
                if (new Date(c.created_at) <= prevChecked) continue;
                const number = Number(String(c.issue_url).split('/').pop());
                fresh.push({ repo: name, private: r.private, kind: 'comment', number,
                    at: c.created_at, author: c.user.login, url: c.html_url, id: c.id });
            }
        } catch (e) {
            errors.push(`${r.private ? 'private repo' : name}: ${e.message}`);
        }
    }

    const sources = {};
    const weekAgo = new Date(now - 7 * 864e5).toISOString().slice(0, 10);
    for (const [name, info] of Object.entries(repoInfo)) {
        if (info.private || info.archived) continue;
        try {
            const head = await api(`/repos/${OWNER}/${name}/commits/${info.default_branch}`);
            const releases = (await api(`/repos/${OWNER}/${name}/releases?per_page=${RELEASES_KEPT}`)) || [];
            const runs = (await api(`/repos/${OWNER}/${name}/actions/runs?status=failure&created=%3E%3D${weekAgo}&per_page=20`)) || {};
            sources[name] = {
                head_sha: head ? head.sha : null,
                head_date: head ? head.commit.committer.date : null,
                releases: releases.filter((x) => !x.draft).map((x) => ({
                    tag: x.tag_name, name: quiet(x.name), prerelease: x.prerelease, published_at: x.published_at,
                    text: `${x.name || x.tag_name}\n\n${String(x.body || '').slice(0, 4000)}`,
                })),
                failed_runs_7d: (runs.workflow_runs || []).map((w) => ({
                    workflow: quiet(w.name), branch: quiet(w.head_branch), at: w.created_at, url: w.html_url,
                })),
            };
        } catch (e) {
            errors.push(`${name}: ${e.message}`);
        }
    }

    // External sources (second issue).
    const extIssue = await findDigestIssue(EXT_LABEL);
    const prevExt = readState(extIssue) || {};
    const ext = await collectExternal(prevExt, now, errors);

    // Free-model trial: notes for new public releases, issues, changelog entries and
    // upstream releases (never on the first run). A job that does not fit in this run's
    // budget stays new and is done in a later run.
    const aiNotes = (prev.ai_notes || []).filter((n) => new Date(n.at) >= keepFrom);
    const useCf = Boolean(CF_TOKEN && CF_ACCOUNT);
    if (prev.checked_utc) {
        const known = new Set(aiNotes.map((n) => n.key));
        const jobs = [];
        const modelJobs = [];
        for (const x of fresh) {
            const key = `issue:${x.repo}#${x.number}`;
            if (x.kind === 'issue' && !x.private && !known.has(key)) jobs.push({ key, at: x.at, system: ISSUE_NOTE, text: x.text });
        }
        for (const job of ext.jobs) if (!known.has(job.key)) jobs.push(job); // changelogs, upstream: few and asked for
        for (const [name, src] of Object.entries(sources)) {
            src.releases.forEach((rel, i) => {
                const key = `release:${name}:${rel.tag}`;
                const prefix = (t) => String(t || '').replace(/\d.*$/, ''); // e.g. "snap-v" in "snap-v1.1.0"
                const older = src.releases.slice(i + 1).find((r) => prefix(r.tag) === prefix(rel.tag));
                const bump = older ? semverBump(rel.tag, older.tag) : null;
                if (rel.published_at && new Date(rel.published_at) >= keepFrom && !known.has(key)) jobs.push({ key, at: rel.published_at, system: RELEASE_NOTE, text: rel.text, bump });
            });
        }
        jobs.forEach((job, i) => {
            const note = { key: job.key, at: job.at, rules: ruleNote(job) };
            if (job.for) note.for = job.for;
            aiNotes.unshift(note);
            if (i < AI_MAX_CALLS && (useCf || GROQ_KEY)) modelJobs.push([job, note]);
        });
        for (const [job, note] of modelJobs) {
            if (useCf) {
                try { note.cloudflare = await askCloudflare(job.system, job.text); } catch (e) { errors.push(`${job.key}: ${e.message}`); }
            }
            if (GROQ_KEY) {
                try { note.groq = await askGroq(job.system, job.text); } catch (e) { errors.push(`${job.key}: ${e.message}`); }
            }
        }
        if ((useCf || GROQ_KEY) && jobs.length > AI_MAX_CALLS) errors.push(`ai: ${jobs.length - AI_MAX_CALLS} notes wait for the next run`);
    }
    // A changelog entry with a note is no longer pending.
    const noted = new Set(aiNotes.map((n) => n.key));
    for (const [key, c] of Object.entries(ext.changelogs)) {
        c.pending = (c.pending || []).filter((t) => !noted.has(`changelog:${key}:${hash(t)}`));
    }
    await pageNotes(ext, prevExt, now, errors);
    delete ext.jobs;
    for (const src of Object.values(sources)) for (const rel of src.releases) delete rel.text;
    for (const x of fresh) delete x.text;

    // Private repositories: a count only. Public ones: the full item.
    const publicItem = (x) => (x.private
        ? { repo: x.repo, private: true, kind: x.kind, at: x.at }
        : x);
    const seen = new Set();
    const items = [...fresh.map(publicItem), ...(prev.items || [])]
        .filter((x) => new Date(x.at) >= keepFrom)
        .filter((x) => {
            const key = `${x.repo}|${x.kind}|${x.number || ''}|${x.id || ''}|${x.at}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .sort((a, b) => (a.at < b.at ? 1 : -1));

    const publicRepos = Object.fromEntries(Object.entries(repoInfo).filter(([, v]) => !v.private));
    const wake = process.env.DRY_RUN ? (prev.wake || {}) : await wakeUpdates(prev.wake, updatesMarks(publicRepos, sources, items, ext), now, errors);

    const state = {
        checked_utc: now.toISOString(),
        covers_private: Boolean(OWN_TOKEN),
        items,
        sources,
        repos: publicRepos,
        private_repos: Object.keys(repoInfo).filter((k) => repoInfo[k].private),
        ai_trial: { cloudflare: Boolean(CF_TOKEN && CF_ACCOUNT) && CF_MODEL, groq: Boolean(GROQ_KEY) && GROQ_MODEL },
        ai_notes: aiNotes,
        wake,
        errors,
    };

    const intro = 'Αυτόματη σύνοψη για τις ρουτίνες του Claude. Ενημερώνεται από το workflow «GitHub digest», μην την επεξεργάζεσαι.';
    const body = makeBody(`${intro} Πεδία: tools/github-digest.js.\n\nΤελευταίος έλεγχος: ${state.checked_utc}. ${OWN_TOKEN ? 'Καλύπτει και τα ιδιωτικά repos (μόνο πλήθος).' : 'Μόνο δημόσια repos: λείπει το secret DIGEST_TOKEN.'}`, state);
    const extBody = makeBody(`${intro} Εξωτερικές πηγές: upstream, δημόσια changelogs, σελίδες, feeds, sites.\n\nΤελευταίος έλεγχος: ${ext.checked_utc}.`, ext);

    if (process.env.DRY_RUN) { // local test: print, write nothing
        const full = process.env.DRY_RUN === 'full';
        console.log(body.slice(0, full ? Infinity : 1500));
        console.log(extBody.slice(0, full ? Infinity : 1500));
        console.log(`dry run: ${fresh.length} new, ${items.length} kept, ${Object.keys(sources).length} sources, sizes ${body.length}/${extBody.length}, errors: ${errors.join('; ') || 'none'}`);
        return;
    }
    const number = await writeIssue(issue, LABEL, TITLE, body);
    await writeIssue(extIssue, EXT_LABEL, EXT_TITLE, extBody);

    if (fresh.length && issue) { // a comment = a GitHub notification for the owner
        const lines = fresh.map((x) => (x.private
            ? `- ιδιωτικό repo: νέο ${x.kind === 'issue' ? 'issue' : 'σχόλιο'}`
            : `- ${x.repo}#${x.number}: ${x.kind === 'issue' ? `νέο issue «${x.title}»` : 'νέο σχόλιο'} από ${quiet(x.author)} ${x.url}`));
        await api(`/repos/${HERE}/issues/${number}/comments`, { token: WRITE_TOKEN, method: 'POST',
            body: { body: `Νέα σε issues (${fresh.length}):\n${lines.join('\n')}` } });
    }

    console.log(`digest #${number}: ${fresh.length} new, ${items.length} kept, ${Object.keys(sources).length} sources, ${errors.length} errors`);
    if (errors.length) console.log(errors.join('\n'));
}

main().catch((e) => {
    console.error(e.message);
    process.exit(1);
});
