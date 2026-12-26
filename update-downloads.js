// update-downloads.js
// Reads the public GitHub Releases download counters of NULL JSFX, Noxpress and
// Soffitta
// and writes them to downloads.json, which the project cards on index.html read.
// No dependencies; needs Node 18+ (global fetch). Run: node update-downloads.js
//
// What counts as a download (exact asset download_count from GitHub):
// - NULL JSFX: every asset of every normal release (plugins, installers, Hub app,
//   Android remotes), except the NULL-JSFX-Catalog.json file that the Hub app reads
//   by itself, and except the "media" / "media-kit" pre-releases (videos, press kit).
// - Noxpress: every asset of every release (all plugins are beta pre-releases),
//   except the .sha256 checksum files.
// - Soffitta: every asset of every release (one tag per tool, <tool>-vX.Y.Z),
//   except the SHA256SUMS.txt checksum files.
//
// It also copies the public stars, forks and watchers of the repositories the
// page shows (project cards and «Σύνδεσμοι») into "repos", so the page never
// calls GitHub itself, plus each project's latest version and date ("version",
// "date"): NULL JSFX = newest normal release, Noxpress and Soffitta = date of
// the newest release (no plugin or tool name), orOS = APP_VERSION in shell.js and the date of the
// newest commit on main, Waymark = date of the newest commit on main.
// Counts run once per Athens day; the versions are checked on every run.

const fs = require('fs');
const path = require('path');

const OUTPUT = path.join(__dirname, 'downloads.json');

// Android apps (APPS-DL): the Koulaxizis Apps download counter (a Cloudflare
// Worker of orOS that serves our F-Droid repositories and counts each APK
// download per app and channel; numbers only). Copied into "android" so the
// page still reads only this file.
const COUNTER = 'https://apps.koulaxizis.workers.dev/stats.json';
const OURS = ['gr.koulaxizis.apps', 'online.useoros.', 'tech.nulljsfx.', 'tech.noxpress.', 'net.glarolykoi.'];

function ours(pkg) {
    return OURS.some((p) => p === pkg || (p.endsWith('.') && pkg.startsWith(p)));
}

async function android(previous) {
    const before = (previous && previous.android) || {};
    try {
        const res = await fetch(COUNTER, { headers: { 'User-Agent': 'koulaxizis-gr-download-counter' } });
        if (!res.ok) throw new Error('counter answered ' + res.status);
        const stats = await res.json();
        if (!stats || stats.v !== 1 || !stats.apps) throw new Error('unexpected counter answer');
        let manager = 0, all = 0, via = 0;
        for (const [pkg, row] of Object.entries(stats.apps)) {
            if (!ours(pkg)) continue;
            for (const [ch, v] of Object.entries(row)) {
                const n = typeof v === 'number' ? v : (v && typeof v.n === 'number' ? v.n : 0);
                all += n;
                if (pkg === 'gr.koulaxizis.apps') manager += n;
                if (ch === 'manager') via += n;
            }
        }
        // never lower than before
        return {
            manager: Math.max(manager, before.manager || 0),
            all: Math.max(all, before.all || 0),
            via: Math.max(via, before.via || 0)
        };
    } catch (e) {
        console.log('Android: counter not read (' + e.message + '), keeping the previous numbers');
        return previous && previous.android ? previous.android : null;
    }
}

const PROJECTS = {
    nulljsfx: {
        name: 'NULL JSFX',
        repo: 'koulaxizis/null-jsfx',
        includeRelease: (rel) => !rel.draft && !rel.prerelease,
        includeAsset: (asset) => !asset.name.toLowerCase().endsWith('.json')
    },
    noxpress: {
        name: 'Noxpress',
        repo: 'koulaxizis/noxpress',
        includeRelease: (rel) => !rel.draft,
        includeAsset: (asset) => !asset.name.toLowerCase().endsWith('.sha256')
    },
    soffitta: {
        name: 'Soffitta',
        repo: 'koulaxizis/soffitta',
        includeRelease: (rel) => !rel.draft,
        includeAsset: (asset) => !/^sha256sums/i.test(asset.name)
    }
};

// Repositories whose stars / forks / watchers the page shows (key -> repo).
const REPOS = {
    nulljsfx: 'koulaxizis/null-jsfx',
    oros: 'koulaxizis/oros',
    noxpress: 'koulaxizis/noxpress',
    waymark: 'koulaxizis/waymark',
    soffitta: 'koulaxizis/soffitta',
    reaper: 'koulaxizis/reaper',
    scribus: 'koulaxizis/scribus'
};

function apiHeaders() {
    const headers = {
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'koulaxizis-gr-download-counter'
    };
    if (process.env.GITHUB_TOKEN) {
        headers['Authorization'] = 'Bearer ' + process.env.GITHUB_TOKEN;
    }
    return headers;
}

// Stars can go down (someone un-stars), so these are the current values, not
// the highest known. A repository that cannot be read keeps its previous numbers.
async function repoStats(previous) {
    const before = (previous && previous.repos) || {};
    const repos = {};
    for (const [key, repo] of Object.entries(REPOS)) {
        try {
            const res = await fetch('https://api.github.com/repos/' + repo, { headers: apiHeaders() });
            if (!res.ok) throw new Error('GitHub API answered ' + res.status);
            const info = await res.json();
            const stars = info.stargazers_count, forks = info.forks_count, watchers = info.subscribers_count;
            if (![stars, forks, watchers].every(Number.isFinite)) throw new Error('unexpected answer');
            repos[key] = { repo, stars, forks, watchers };
            console.log(repo + ': ' + stars + ' stars, ' + forks + ' forks, ' + watchers + ' watchers');
        } catch (e) {
            console.log(repo + ': not read (' + e.message + '), keeping the previous numbers');
            if (before[key]) repos[key] = before[key];
        }
    }
    return repos;
}

async function fetchAllReleases(repo) {
    const headers = apiHeaders();

    const releases = [];
    for (let page = 1; page <= 50; page++) {
        const url = 'https://api.github.com/repos/' + repo + '/releases?per_page=100&page=' + page;
        const res = await fetch(url, { headers });
        if (!res.ok) {
            throw new Error(repo + ': GitHub API answered ' + res.status + ' on page ' + page);
        }
        const batch = await res.json();
        if (!Array.isArray(batch)) {
            throw new Error(repo + ': unexpected GitHub API answer on page ' + page);
        }
        releases.push(...batch);
        if (batch.length < 100) return releases;
    }
    throw new Error(repo + ': more than 50 pages of releases, refusing to guess');
}

// Athens date, YYYY-MM-DD
function athensDate(when) {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Athens', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(when);
}

async function countDownloads(project) {
    const releases = await fetchAllReleases(project.repo);
    let downloads = 0;
    let counted = 0;
    let newest = null;
    for (const rel of releases) {
        if (!project.includeRelease(rel)) continue;
        counted++;
        if (rel.published_at && (!newest || rel.published_at > newest.published_at)) newest = rel;
        for (const asset of rel.assets || []) {
            if (project.includeAsset(asset)) downloads += asset.download_count;
        }
    }
    return { downloads, releases: counted, newest };
}

// Latest version / date of the projects that are not counted by releases.
async function latestFromMain(repo, versionFile, versionPattern) {
    const out = {};
    const res = await fetch('https://api.github.com/repos/' + repo + '/commits?per_page=1', { headers: apiHeaders() });
    if (!res.ok) throw new Error('GitHub API answered ' + res.status);
    const commits = await res.json();
    const when = commits && commits[0] && commits[0].commit && commits[0].commit.committer && commits[0].commit.committer.date;
    if (!when) throw new Error('no commit date');
    out.date = athensDate(new Date(when));
    if (versionFile) {
        const raw = await fetch('https://raw.githubusercontent.com/' + repo + '/HEAD/' + versionFile, { headers: { 'User-Agent': 'koulaxizis-gr-download-counter' } });
        if (!raw.ok) throw new Error(versionFile + ' answered ' + raw.status);
        const m = (await raw.text()).match(versionPattern);
        if (m) out.version = m[1];
    }
    return out;
}

const FROM_MAIN = {
    oros: ['koulaxizis/oros', 'shell.js', /APP_VERSION\s*=\s*["']([0-9][0-9A-Za-z.\-]*)["']/],
    waymark: ['koulaxizis/waymark', null, null]
};

// Version and date shown on a card for a project counted by releases.
function versionOf(key, release) {
    const out = { date: athensDate(new Date(release.published_at)) };
    if (key === 'nulljsfx') out.version = release.tag_name;
    return out;
}

async function latestFromMainAll() {
    const latest = {};
    for (const [key, [repo, file, pattern]] of Object.entries(FROM_MAIN)) {
        try {
            latest[key] = await latestFromMain(repo, file, pattern);
        } catch (e) {
            console.log(repo + ': latest version not read (' + e.message + ')');
        }
    }
    return latest;
}

// Writes version / date into repos; a value that could not be read this time
// keeps the previous one. Returns true when anything differs from previous.
function applyLatest(repos, latest, previous) {
    let changed = false;
    for (const [key, info] of Object.entries(latest)) {
        if (!repos[key]) continue;
        const before = (previous && previous.repos && previous.repos[key]) || {};
        if (info.version || before.version) repos[key].version = info.version || before.version;
        if (info.date || before.date) repos[key].date = info.date || before.date;
        if (repos[key].version !== before.version || repos[key].date !== before.date) changed = true;
        console.log(repos[key].repo + ': latest ' + (repos[key].version || '-') + ' on ' + (repos[key].date || '-'));
    }
    return changed;
}

// Newest included release from the first page only (GitHub lists the newest
// first), so a versions-only run does not read every page of releases.
async function newestRelease(project) {
    const res = await fetch('https://api.github.com/repos/' + project.repo + '/releases?per_page=30', { headers: apiHeaders() });
    if (!res.ok) throw new Error('GitHub API answered ' + res.status);
    const batch = await res.json();
    if (!Array.isArray(batch)) throw new Error('unexpected GitHub API answer');
    let newest = null;
    for (const rel of batch) {
        if (!project.includeRelease(rel)) continue;
        if (rel.published_at && (!newest || rel.published_at > newest.published_at)) newest = rel;
    }
    return newest;
}

// A later run of the same Athens day: only the projects' version and date may
// change. Counts, stars, "updated" and the Android numbers stay as they are,
// and the file is written only when a version or date changed.
async function versionsOnly(previous) {
    const latest = {};
    for (const [key, project] of Object.entries(PROJECTS)) {
        try {
            const rel = await newestRelease(project);
            if (rel) latest[key] = versionOf(key, rel);
        } catch (e) {
            console.log(project.repo + ': latest version not read (' + e.message + ')');
        }
    }
    Object.assign(latest, await latestFromMainAll());
    const data = JSON.parse(JSON.stringify(previous));
    data.repos = data.repos || {};
    if (!applyLatest(data.repos, latest, previous)) {
        console.log('Counts already updated today (' + previous.updated + ') and no new version, nothing to do');
        return;
    }
    fs.writeFileSync(OUTPUT, JSON.stringify(data, null, 2) + '\n');
    console.log('downloads.json: new version or date written, counts kept from ' + previous.updated);
}

async function main() {
    let previous = null;
    try {
        previous = JSON.parse(fs.readFileSync(OUTPUT, 'utf8'));
    } catch (e) {
        previous = null;
    }

    // Athens date, YYYY-MM-DD
    const updated = athensDate(new Date());

    // The workflow is scheduled every 4 hours. Download counts, stars and the
    // Android numbers change once per Athens day (the first run of the day);
    // the later runs only bring in a new version or date of a project, so a
    // release shows on the cards the same day (Chris 2026-12-26).
    if (process.env.SKIP_IF_TODAY === '1' && previous && previous.updated === updated) {
        await versionsOnly(previous);
        return;
    }

    const projects = {};
    const latest = {};
    for (const [key, project] of Object.entries(PROJECTS)) {
        const result = await countDownloads(project);
        if (result.newest) latest[key] = versionOf(key, result.newest);
        const before = previous && previous.projects && previous.projects[key]
            ? previous.projects[key].downloads
            : 0;
        // GitHub counters never go down unless a release is deleted; keep the
        // highest known value so a deleted release does not shrink the number.
        projects[key] = {
            name: project.name,
            repo: project.repo,
            downloads: Math.max(result.downloads, before),
            releases: result.releases
        };
        console.log(project.name + ': ' + result.downloads + ' downloads in ' + result.releases + ' releases');
    }

    const data = {
        updated,
        source: 'GitHub Releases (asset download_count)',
        projects
    };
    Object.assign(latest, await latestFromMainAll());
    const repos = await repoStats(previous);
    applyLatest(repos, latest, previous);
    if (Object.keys(repos).length) data.repos = repos;
    const droid = await android(previous);
    if (droid) {
        data.android = droid;
        console.log('Android: ' + JSON.stringify(droid));
    }

    fs.writeFileSync(OUTPUT, JSON.stringify(data, null, 2) + '\n');
    console.log('downloads.json written for ' + updated);
}

main().catch((err) => {
    console.error(err.message);
    process.exit(1);
});
