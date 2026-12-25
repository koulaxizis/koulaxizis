// tools/collect-feeds.js
// FEEDS-1 (Chris 2026-12-24): turns new items of the Greek RSS feeds of Chris's own
// projects (tools/feed-sources.json) into «Ενημερώσεις» entries, without any AI model.
//
// Every run it reads each feed, keeps the items that are newer than `since`, younger
// than `maxAgeDays`, not in tools/feeds-seen.json, not in a closed (declined) feed PR
// and not matching a skip pattern, writes each as an updates.json entry (template or
// the item's own <kx:summary>), checks it with tools/check-updates.js, and then:
// - mode "propose": rebuilds the branch feeds/updates from main with those entries
//   (updates.json, tools/feeds-seen.json, footer version, rotated archive, feed.xml)
//   and opens or updates ONE pull request labelled "feed-updates" for Chris's yes.
//   Merging it is the yes; closing it without merging declines its items for good.
// - mode "auto" (only after the trial, on Chris's word): the same PR, merged at once.
// Nothing new: nothing is written, an open PR stays as it is.
//
// No dependencies; Node 18+. DRY_RUN=1 prints the entries and writes nothing.
// Env: GITHUB_TOKEN (contents + pull-requests write), GITHUB_REPOSITORY.
// Feeds are fetched with a browser-like User-Agent: glarolykoi.net answers 403 to
// GitHub's runners otherwise (first run, 2026-12-24), as sites-uptime.yml found too.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { checkEntry, MONTHS, MAX_CHARS, chars } = require('./check-updates.js');

const ROOT = path.join(__dirname, '..');
const DRY = process.env.DRY_RUN === '1';
const TOKEN = process.env.GITHUB_TOKEN || '';
const REPO = process.env.GITHUB_REPOSITORY || 'koulaxizis/koulaxizis';
const OWNER = REPO.split('/')[0];
const BRANCH = 'feeds/updates';
const LABEL = 'feed-updates';
const GUIDS_RE = /<!-- feed-guids: (\[[\s\S]*?\]) -->/;

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const writeJson = (rel, data) => fs.writeFileSync(path.join(ROOT, rel), JSON.stringify(data, null, 2) + '\n');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();

async function api(p, { method = 'GET', body } = {}) {
    const res = await fetch(`https://api.github.com${p}`, {
        method,
        headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'koulaxizis-collect-feeds',
            ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
            ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 404) return null;
    if (!res.ok) {
        const text = await res.text();
        let hint = '';
        if (res.status === 403 && p.endsWith('/pulls')) {
            hint = ' (turn on Settings > Actions > General > "Allow GitHub Actions to create and approve pull requests")';
        }
        throw new Error(`${method} ${p}: HTTP ${res.status}${hint} ${text.slice(0, 200)}`);
    }
    return res.status === 204 ? null : res.json();
}

// --- RSS ---------------------------------------------------------------------------

function decode(s) {
    return String(s || '')
        .replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1')
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
        .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
        .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ')
        .trim();
}

function tag(xml, name) {
    const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
    return m ? decode(m[1]) : '';
}

function parseItems(xml) {
    return (xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || []).map((it) => {
        const link = tag(it, 'link');
        const summary = (it.match(/<[a-z0-9]+:summary(?:\s[^>]*)?>([\s\S]*?)<\/[a-z0-9]+:summary>/i) || [])[1];
        return {
            title: tag(it, 'title'),
            link,
            guid: tag(it, 'guid') || link,
            pubDate: tag(it, 'pubDate'),
            summary: summary ? decode(summary) : '',
        };
    });
}

// --- entries -------------------------------------------------------------------------

function athens(date) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Athens', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map((p) => [p.type, p.value]));
    const iso = `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
    const display = `${+parts.day} ${MONTHS[+parts.month - 1]} ${parts.year}, ${parts.hour}:${parts.minute}`;
    return { iso, display, ddmmyyyy: `${parts.day}/${parts.month}/${parts.year}` };
}

function compose(src, item) {
    const link = src.link || item.link;
    if (item.summary) {
        return /https?:\/\//.test(item.summary) ? item.summary : `${item.summary} ${link}`;
    }
    const template = src.template || '{title}. {link}';
    let title = item.title.replace(/[.\s]+$/, '');
    let text = template.replace('{title}', title).replace('{link}', link);
    // Too long: shorten the title at a word, never the link.
    while (chars(text) > MAX_CHARS && title.includes(' ')) {
        title = title.slice(0, title.lastIndexOf(' ')).replace(/[,:;·\s]+$/, '') + '…';
        text = template.replace('{title}', title).replace('{link}', link);
    }
    return text;
}

async function declinedGuids() {
    const out = new Set();
    for (let page = 1; page <= 5; page++) {
        const prs = await api(`/repos/${REPO}/pulls?state=closed&per_page=100&page=${page}`);
        if (!prs || !prs.length) break;
        for (const pr of prs) {
            if (pr.merged_at || !(pr.labels || []).some((l) => l.name === LABEL)) continue;
            const m = (pr.body || '').match(GUIDS_RE);
            if (m) { try { JSON.parse(m[1]).forEach((g) => out.add(g)); } catch { /* ignore */ } }
        }
        if (prs.length < 100) break;
    }
    return out;
}

async function collect(cfg, seen, declined) {
    const since = new Date(cfg.since);
    const oldest = new Date(Date.now() - (cfg.maxAgeDays || 14) * 864e5);
    const globalSkip = (cfg.skip || []).map((p) => new RegExp(p, 'i'));
    const entries = [];
    const report = [];
    for (const src of cfg.sources) {
        let xml;
        try {
            const res = await fetch(src.url, { headers: { 'User-Agent': 'Mozilla/5.0 (koulaxizis-collect-feeds)' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
            if (!res.ok) { report.push(`${src.name}: HTTP ${res.status}, skipped`); continue; }
            xml = await res.text();
        } catch (e) {
            report.push(`${src.name}: ${e.message}, skipped`);
            continue;
        }
        const skip = globalSkip.concat((src.skip || []).map((p) => new RegExp(p, 'i')));
        let kept = 0;
        for (const item of parseItems(xml)) {
            const key = `${src.id}:${item.guid}`;
            const when = new Date(item.pubDate);
            if (!item.title || !item.guid || isNaN(when)) continue;
            const srcSince = src.since ? new Date(src.since) : since;
            if (when < since || when < srcSince || when < oldest || when > new Date(Date.now() + 36e5)) continue;
            if (seen[key] || declined.has(key)) continue;
            const text = `${item.title} ${item.summary}`;
            if (skip.some((re) => re.test(text))) { report.push(`${src.name}: «${item.title}» matches a skip rule`); continue; }
            // Chris 2026-12-25: every entry uses the room up to 280 characters, never a bare
            // title. Without a <kx:summary> the item waits (not marked seen) until the feed has one.
            if (cfg.requireSummary && !item.summary) { report.push(`${src.name}: «${item.title}» waits: no kx:summary`); continue; }
            const t = athens(when);
            const entry = { date: t.iso, displayDate: t.display, content: compose(src, item), tags: src.tags.slice() };
            const { errors } = checkEntry(entry);
            if (errors.length) { report.push(`${src.name}: «${item.title}» left out: ${errors.join('; ')}`); continue; }
            entries.push({ key, source: src.name, entry });
            kept++;
        }
        report.push(`${src.name}: ${kept} new item(s)`);
    }
    entries.sort((a, b) => (a.entry.date < b.entry.date ? 1 : -1));
    return { entries: entries.slice(0, cfg.maxPerRun || 6), report };
}

// --- writing ---------------------------------------------------------------------------

function bumpFooter(today) {
    const file = path.join(ROOT, 'index.html');
    const html = fs.readFileSync(file, 'utf8');
    const re = /V(\d+)\.(\d{2}) \| \d{2}\/\d{2}\/\d{4}/;
    const m = html.match(re);
    if (!m) throw new Error('footer version line not found in index.html');
    const next = Math.round((+`${m[1]}.${m[2]}` + 0.01) * 100) / 100;
    const [maj, min] = next.toFixed(2).split('.');
    const version = `V${maj}.${min}`;
    fs.writeFileSync(file, html.replace(re, `${version} | ${today}`));
    return version;
}

function prBody(picked, version, mode, report) {
    const lines = picked.map((p, i) => `${i + 1}. ${p.entry.tags.join(' ')} **${p.source}**, ${p.entry.displayDate} (${chars(p.entry.content)}/${MAX_CHARS})\n   > ${p.entry.content}`);
    return [
        '<!-- claude-projects-attribution: {"github_login":"koulaxizis"} -->',
        '',
        `Νέες ενημερώσεις από τα feeds των projects (FEEDS-1), footer ${version}.`,
        '',
        ...lines,
        '',
        mode === 'auto'
            ? 'Mode auto: merged by the workflow after the checks.'
            : '**Merge = έγκριση όλων. Close χωρίς merge = απόρριψη (δεν ξαναπροτείνονται).** Για διόρθωση, άλλαξε το κείμενο στο `updates.json` του PR ή γράψε στο thread.',
        '',
        '<details><summary>Run report</summary>',
        '',
        ...report.map((r) => `- ${r}`),
        '',
        '</details>',
        '',
        `<!-- feed-guids: ${JSON.stringify(picked.map((p) => p.key))} -->`,
        '',
        '---',
        '_Generated by tools/collect-feeds.js (GitHub Actions, no AI model)_',
    ].join('\n');
}

// The trial (Chris 2026-12-25): every item waits for Chris's yes until trialEnds; from
// then on the PR merges by itself (Chris: «μετά βγαίνουν μόνα τους»).
function effectiveMode(cfg, now = new Date()) {
    if (cfg.mode === 'auto') return 'auto';
    if (cfg.trialEnds && now >= new Date(cfg.trialEnds)) return 'auto';
    return 'propose';
}

async function main() {
    const cfg = readJson('tools/feed-sources.json');
    cfg.mode = effectiveMode(cfg);
    console.log(`Mode: ${cfg.mode}${cfg.trialEnds ? ` (trial ends ${cfg.trialEnds})` : ''}`);
    const seenFile = readJson('tools/feeds-seen.json');
    const declined = DRY && !TOKEN ? new Set() : await declinedGuids();
    const { entries, report } = await collect(cfg, seenFile.seen, declined);
    report.forEach((r) => console.log(r));

    const open = DRY && !TOKEN ? [] : (await api(`/repos/${REPO}/pulls?state=open&head=${OWNER}:${BRANCH}`)) || [];
    const pr = open[0];
    const prKeys = pr && (pr.body || '').match(GUIDS_RE) ? JSON.parse(pr.body.match(GUIDS_RE)[1]) : [];
    const keys = entries.map((e) => e.key);
    if (!entries.length) { console.log('Nothing new.'); return; }
    if (pr && keys.length === prKeys.length && keys.every((k) => prKeys.includes(k))) {
        console.log(`PR #${pr.number} already holds these ${keys.length} item(s).`);
        return;
    }
    if (DRY) { console.log(JSON.stringify(entries.map((e) => e.entry), null, 2)); return; }

    // Rebuild the branch from main with every item not yet published.
    git('checkout', '-B', BRANCH, 'origin/main');
    const data = readJson('updates.json');
    data.updates = entries.map((e) => e.entry).concat(data.updates)
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    writeJson('updates.json', data);
    const now = new Date();
    entries.forEach((e) => { seenFile.seen[e.key] = { source: e.source, date: e.entry.date, added: now.toISOString() }; });
    writeJson('tools/feeds-seen.json', seenFile);
    const version = bumpFooter(athens(now).ddmmyyyy);
    execFileSync('node', ['rotate-updates.js'], { cwd: ROOT, stdio: 'inherit' });
    execFileSync('node', ['generate-rss.js'], { cwd: ROOT, stdio: 'inherit' });
    execFileSync('node', ['tools/check-updates.js', 'updates.json'], { cwd: ROOT, stdio: 'inherit' });

    git('config', 'user.name', 'github-actions[bot]');
    git('config', 'user.email', 'github-actions[bot]@users.noreply.github.com');
    git('add', 'updates.json', 'updates-archive.json', 'feed.xml', 'index.html', 'tools/feeds-seen.json');
    git('commit', '-m', `Updates from project feeds: ${entries.length} item(s) (${version})`);
    git('push', '--force', 'origin', BRANCH);

    const title = `Updates from project feeds: ${entries.map((e) => e.source).filter((v, i, a) => a.indexOf(v) === i).join(', ')} (${version})`;
    const body = prBody(entries, version, cfg.mode, report);
    let number;
    if (pr) {
        await api(`/repos/${REPO}/pulls/${pr.number}`, { method: 'PATCH', body: { title, body } });
        number = pr.number;
    } else {
        const made = await api(`/repos/${REPO}/pulls`, { method: 'POST', body: { title, body, head: BRANCH, base: 'main' } });
        number = made.number;
        await api(`/repos/${REPO}/labels`, { method: 'POST', body: { name: LABEL, color: '0E8A16', description: 'Updates from project feeds (FEEDS-1)' } }).catch(() => null);
        await api(`/repos/${REPO}/issues/${number}/labels`, { method: 'POST', body: { labels: [LABEL] } }).catch(() => null);
        await api(`/repos/${REPO}/issues/${number}/assignees`, { method: 'POST', body: { assignees: [OWNER] } }).catch(() => null);
    }
    console.log(`PR #${number}: ${entries.length} item(s).`);

    if (cfg.mode === 'auto') {
        await api(`/repos/${REPO}/pulls/${number}/merge`, { method: 'PUT', body: { merge_method: 'squash' } });
        console.log(`PR #${number} merged (mode auto).`);
    }
}

main().catch((e) => { console.log(`::error::${e.message}`); process.exit(1); });
