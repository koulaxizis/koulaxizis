#!/usr/bin/env node
// tools/links-numbers.js: the «Σύνδεσμοι» numbers of index.html that a public page shows
// (2027 plan Σ2, approved by Chris 2026-12-24; project rule 9b lets new numbers merge
// without asking). No AI model.
//   OpenStreetMap: edits and notes (user page). Steam: level and badges (profile page).
// GitHub stars, forks and watchers already come from downloads.json (update-downloads).
// Metabook, Vinted and the GitHub achievements stay with the weekly stats routine and Chris:
// Vinted is never read automatically (rule 16).
// A number that cannot be read, or that went DOWN by more than 10 %, is left as it is and
// reported. When a number changed, the script rebuilds the branch links/numbers from main
// (numbers, footer version and date, CACHE_NAME in sw.js), runs the rules check, opens a PR
// and merges it.
// Usage: node tools/links-numbers.js            (needs GITHUB_TOKEN for the PR)
//        DRY_RUN=1 node tools/links-numbers.js  (prints what it read, changes nothing)
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DRY = Boolean(process.env.DRY_RUN);
const TOKEN = process.env.GITHUB_TOKEN || '';
const REPO = process.env.GITHUB_REPOSITORY || 'koulaxizis/koulaxizis';
const OWNER = REPO.split('/')[0];
const BRANCH = 'links/numbers';
const UA = 'Mozilla/5.0 (koulaxizis.gr links-numbers; GitHub Actions)';

const OSM_USER = 'https://www.openstreetmap.org/user/%CE%A7%CF%81%CE%AE%CF%83%CF%84%CE%BF%CF%82%20%CE%9A%CE%BF%CF%85%CE%BB%CE%B1%CE%BE%CE%AF%CE%B6%CE%B7%CF%82';
const STEAM = 'https://steamcommunity.com/id/koulaxizis/';

// Greek thousands separator: 1582 -> "1.582".
const greek = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const toInt = (s) => Number(String(s).replace(/[^\d]/g, ''));

// Each line of index.html that carries numbers: how to find it and how to write it.
const LINES = [
    {
        name: 'OpenStreetMap',
        re: /🗺️ ([\d.]+) επεξεργασίες \/ ([\d.]+) σημειώσεις/,
        write: (v) => `🗺️ ${greek(v[0])} επεξεργασίες / ${greek(v[1])} σημειώσεις`,
        async read() {
            const html = await get(OSM_USER);
            const count = (what) => {
                const m = html.match(new RegExp(`href="[^"]*/${what}"[^>]*>[\\s\\S]{0,200}?count-number[^>]*>\\s*([\\d.,\\s]+?)\\s*<`));
                return m ? toInt(m[1]) : null;
            };
            return [count('history'), count('notes')];
        },
    },
    {
        name: 'Steam',
        re: /🎮 Επίπεδο (\d+) \/ (\d+) εμβλήματα/,
        write: (v) => `🎮 Επίπεδο ${v[0]} / ${v[1]} εμβλήματα`,
        async read() {
            const html = await get(STEAM);
            const level = html.match(/friendPlayerLevelNum">\s*(\d+)\s*</);
            const badges = html.match(/\/badges\/?"[\s\S]{0,400}?profile_count_link_total">\s*([\d,.]+)\s*</);
            return [level ? toInt(level[1]) : null, badges ? toInt(badges[1]) : null];
        },
    },
];

async function get(url) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
}

async function api(p, opts = {}) {
    const res = await fetch(`https://api.github.com${p}`, {
        method: opts.method || 'GET',
        headers: { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    if (!res.ok) throw new Error(`GitHub ${opts.method || 'GET'} ${p}: HTTP ${res.status}`);
    return res.status === 204 ? null : res.json();
}

const git = (...args) => execFileSync('git', args, { cwd: ROOT, stdio: 'inherit' });

function athensDate(d) {
    const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Athens', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
    return p; // dd/mm/yyyy
}

async function main() {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const report = [];
    const changes = [];
    for (const line of LINES) {
        const m = html.match(line.re);
        if (!m) { report.push(`${line.name}: line not found in index.html`); continue; }
        const old = m.slice(1).map(toInt);
        let now;
        try { now = await line.read(); } catch (e) { report.push(`${line.name}: page not read (${e.message})`); continue; }
        const next = old.map((o, i) => {
            const n = now[i];
            if (n == null || !Number.isFinite(n) || n <= 0) return o;
            if (n < o * 0.9) { report.push(`${line.name}: ${o} -> ${n} looks wrong (down more than 10 %), kept ${o}`); return o; }
            return n;
        });
        if (now.some((n) => n == null)) report.push(`${line.name}: a number was not found on the page, kept as it is`);
        report.push(`${line.name}: ${old.join(' / ')} -> read ${now.map((n) => (n == null ? '?' : n)).join(' / ')}`);
        if (next.some((n, i) => n !== old[i])) changes.push({ line, from: m[0], to: line.write(next) });
    }
    report.forEach((r) => console.log(r));
    if (!changes.length) { console.log('No number changed.'); return; }
    changes.forEach((c) => console.log(`change: ${c.from}  =>  ${c.to}`));
    if (DRY) return;
    if (!TOKEN) throw new Error('GITHUB_TOKEN is not set');

    git('fetch', 'origin', 'main');
    git('checkout', '-B', BRANCH, 'origin/main');
    let page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    for (const c of changes) {
        const m = page.match(c.line.re);
        if (m) page = page.replace(m[0], c.to);
    }
    // Footer version and date (project rule 5), as tools/collect-feeds.js does it.
    const foot = /V(\d+)\.(\d{2}) \| \d{2}\/\d{2}\/\d{4}/;
    const fm = page.match(foot);
    if (!fm) throw new Error('footer version line not found in index.html');
    const next = Math.round((+`${fm[1]}.${fm[2]}` + 0.01) * 100) / 100;
    const version = `V${next.toFixed(2)}`;
    page = page.replace(foot, `${version} | ${athensDate(new Date())}`);
    fs.writeFileSync(path.join(ROOT, 'index.html'), page);
    // index.html is in the sw.js urlsToCache list and more than the footer changed: bump CACHE_NAME.
    const swFile = path.join(ROOT, 'sw.js');
    const sw = fs.readFileSync(swFile, 'utf8');
    const cm = sw.match(/CACHE_NAME = 'koulaxizis-v(\d+)'/);
    if (!cm) throw new Error('CACHE_NAME not found in sw.js');
    fs.writeFileSync(swFile, sw.replace(cm[0], `CACHE_NAME = 'koulaxizis-v${Number(cm[1]) + 1}'`));
    execFileSync('node', ['tools/check-repo-rules.js'], { cwd: ROOT, stdio: 'inherit' });

    git('config', 'user.name', 'github-actions[bot]');
    git('config', 'user.email', 'github-actions[bot]@users.noreply.github.com');
    git('add', 'index.html', 'sw.js');
    git('commit', '-m', `Σύνδεσμοι numbers: ${changes.map((c) => c.line.name).join(', ')} (${version})`);
    git('push', '--force', 'origin', BRANCH);

    const title = `Σύνδεσμοι numbers: ${changes.map((c) => c.line.name).join(', ')} (${version})`;
    const body = [
        '<!-- claude-projects-attribution: {"github_login":"koulaxizis"} -->',
        '',
        'Νέοι αριθμοί στους «Σύνδεσμοι» (Σ2, κανόνας 9b: μπαίνουν χωρίς ερώτηση):',
        '',
        ...changes.map((c) => `- ${c.from} → ${c.to}`),
        '',
        `Footer ${version}, CACHE_NAME +1.`,
        '',
        '<details><summary>Run report</summary>',
        '',
        ...report.map((r) => `- ${r}`),
        '',
        '</details>',
        '',
        '---',
        '_Generated by tools/links-numbers.js (GitHub Actions, no AI model)_',
    ].join('\n');
    const open = (await api(`/repos/${REPO}/pulls?state=open&head=${OWNER}:${BRANCH}`)) || [];
    let number;
    if (open[0]) {
        number = open[0].number;
        await api(`/repos/${REPO}/pulls/${number}`, { method: 'PATCH', body: { title, body } });
    } else {
        number = (await api(`/repos/${REPO}/pulls`, { method: 'POST', body: { title, body, head: BRANCH, base: 'main' } })).number;
        await api(`/repos/${REPO}/issues/${number}/assignees`, { method: 'POST', body: { assignees: [OWNER] } }).catch(() => null);
    }
    try {
        await api(`/repos/${REPO}/pulls/${number}/merge`, { method: 'PUT', body: { merge_method: 'squash' } });
        console.log(`PR #${number} merged.`);
    } catch (e) {
        // e.g. another footer bump landed first: the PR stays open, next week's run rebuilds it.
        console.log(`::warning::PR #${number} not merged (${e.message}); it is rebuilt from main on the next run.`);
    }
}

main().catch((e) => { console.log(`::error::${e.message}`); process.exit(1); });
