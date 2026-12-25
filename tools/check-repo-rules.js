#!/usr/bin/env node
// Repo and site rules that need no judgement (2027 plan Σ4 + Σ6, approved by Chris 2026-12-24).
// The quarterly Claude reviews keep the parts that need judgement; this script checks the
// mechanical ones on every pull request and every Monday:
//   Workflows (CLAUDE.md "Workflows"): every action and container pinned by commit SHA or
//     digest, every job has timeout-minutes, top-level permissions, no npm cache / npm ci.
//   Pages (CLAUDE.md "The site"): every page has a Content-Security-Policy with only
//     'self'-type sources (no hosts), no third-party script/style/font/image/frame requests,
//     no remote url() or @import in CSS, no Ko-fi on the public site.
// Usage: node tools/check-repo-rules.js   (exit 1 and one line per problem when a rule breaks)
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const problems = [];
const bad = (file, msg) => problems.push(`${file}: ${msg}`);
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function walk(dir, ext, skip) {
    const out = [];
    for (const name of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
        const rel = dir === '.' ? name.name : `${dir}/${name.name}`;
        if (name.name.startsWith('.') || skip.some((s) => rel === s || rel.startsWith(`${s}/`))) continue;
        if (name.isDirectory()) out.push(...walk(rel, ext, skip));
        else if (ext.some((e) => rel.endsWith(e))) out.push(rel);
    }
    return out;
}

// --- workflows -------------------------------------------------------------------------

function checkWorkflow(rel) {
    const text = read(rel);
    const lines = text.split('\n');
    if (!/^permissions:/m.test(text)) bad(rel, 'no top-level permissions block');
    if (/\bnpm ci\b/.test(text)) bad(rel, 'uses npm ci (there is no lockfile)');
    if (/^\s*cache:\s*['"]?npm/m.test(text)) bad(rel, 'uses the npm cache');

    lines.forEach((line, i) => {
        const uses = line.match(/^\s*-?\s*uses:\s*['"]?([^'"\s#]+)/);
        if (uses) {
            const ref = uses[1];
            const local = ref.startsWith('./');
            const docker = ref.startsWith('docker://') && /@sha256:[0-9a-f]{64}$/.test(ref);
            if (!local && !docker && !/@[0-9a-f]{40}$/.test(ref)) bad(rel, `line ${i + 1}: action not pinned by commit SHA: ${ref}`);
        }
        const image = line.match(/^\s*image:\s*['"]?([^'"\s#]+)/);
        if (image && !/@sha256:[0-9a-f]{64}$/.test(image[1])) bad(rel, `line ${i + 1}: container image not pinned by digest: ${image[1]}`);
    });

    // Jobs: keys two spaces under the top-level "jobs:"; each needs its own timeout-minutes.
    const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
    if (start < 0) { bad(rel, 'no jobs block'); return; }
    let job = null;
    let hasTimeout = false;
    const close = () => { if (job && !hasTimeout) bad(rel, `job "${job}" has no timeout-minutes`); };
    for (let i = start + 1; i < lines.length; i++) {
        const l = lines[i];
        if (/^\S/.test(l)) break; // next top-level key
        const key = l.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
        if (key) { close(); job = key[1]; hasTimeout = false; continue; }
        if (/^ {4}timeout-minutes:\s*\d+/.test(l)) hasTimeout = true;
    }
    close();
}

// --- pages -----------------------------------------------------------------------------

const SAFE_SOURCE = /^('self'|'none'|'unsafe-inline'|data:|blob:|'strict-dynamic'|'nonce-[^']+'|'sha(256|384|512)-[^']+')$/;

// Known exceptions, by page and directive. admin.html is the owner's own editor, not a page for
// visitors: it talks to the GitHub API to save updates.json.
const CSP_ALLOWED = {
    'admin.html': { 'connect-src': ['https://api.github.com', 'https://raw.githubusercontent.com'] },
};

function checkPage(rel) {
    const html = read(rel);
    const meta = html.match(/<meta\s+http-equiv=["']Content-Security-Policy["']\s+content=(["'])([\s\S]*?)\1/i);
    if (!meta) bad(rel, 'no Content-Security-Policy meta tag');
    else {
        for (const part of meta[2].split(';')) {
            const [directive, ...sources] = part.trim().split(/\s+/);
            if (!directive) continue;
            const allowed = (CSP_ALLOWED[rel] || {})[directive] || [];
            const hosts = sources.filter((s) => !SAFE_SOURCE.test(s) && !allowed.includes(s));
            if (hosts.length) bad(rel, `CSP ${directive} allows other sources: ${hosts.join(' ')}`);
        }
    }

    // Resources the browser loads by itself. Plain links (<a href>) are fine.
    const tags = html.match(/<(script|img|iframe|source|video|audio|embed|object|link)\b[^>]*>/gi) || [];
    for (const tag of tags) {
        const name = tag.match(/^<(\w+)/)[1].toLowerCase();
        if (name === 'link') {
            const rels = (tag.match(/\brel=["']([^"']+)["']/i) || [, ''])[1].toLowerCase().split(/\s+/);
            const loads = rels.some((r) => ['stylesheet', 'icon', 'preload', 'prefetch', 'modulepreload', 'manifest', 'apple-touch-icon', 'preconnect', 'dns-prefetch'].includes(r));
            if (!loads) continue;
        }
        const url = (tag.match(/\b(?:src|href|data|poster)=["'](https?:)?\/\/[^"']+["']/i) || [])[0];
        if (url) bad(rel, `third-party request: ${tag.slice(0, 120)}`);
    }
    if (/ko-?fi\.com/i.test(html)) bad(rel, 'mentions Ko-fi');
}

function checkCss(rel) {
    const css = read(rel);
    if (/url\(\s*['"]?(https?:)?\/\//i.test(css)) bad(rel, 'remote url() in CSS');
    if (/@import\s+(url\()?\s*['"]?(https?:)?\/\//i.test(css)) bad(rel, 'remote @import in CSS');
}

function checkPublicText(rel) {
    if (/ko-?fi\.com/i.test(read(rel))) bad(rel, 'mentions Ko-fi');
}

// --- run -------------------------------------------------------------------------------

const VENDORED = ['assets/emoji/picmo', 'assets/fontawesome', 'node_modules'];
walk('.github/workflows', ['.yml', '.yaml'], []).forEach(checkWorkflow);
walk('.', ['.html'], VENDORED).forEach(checkPage);
walk('.', ['.css'], VENDORED).forEach(checkCss);
['updates.json', 'feed.xml', 'llms.txt', 'manifest.json'].filter((f) => fs.existsSync(path.join(ROOT, f))).forEach(checkPublicText);

if (problems.length) {
    problems.forEach((p) => console.log(`::error::${p}`));
    console.log(`${problems.length} rule problem(s).`);
    process.exit(1);
}
console.log('All repo and site rules hold.');
