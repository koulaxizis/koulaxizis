#!/usr/bin/env node
// Monthly Lighthouse scores for koulaxizis.gr (2027 plan Σ5, approved by Chris 2026-12-24).
// Runs Lighthouse (mobile, the default) on the live pages and compares each category with
// a floor. Writes a Markdown report and a JSON file; the workflow opens or updates an issue
// labelled "site-quality" only when a score is under its floor, so Claude wakes only then.
// No AI model, nothing is sent anywhere except the page requests themselves.
//
// Usage: node tools/site-quality.js [--json scores.json] [--md report.md]
//   needs: the lighthouse CLI on PATH (npm install --no-save lighthouse) and Chrome
//   (CHROME_PATH). Exit code: 0 all above the floors, 1 a score under a floor, 2 broken.
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = process.env.SITE_URL || 'https://koulaxizis.gr';
const PAGES = ['/', '/card/', '/support/', '/work-with-me/', '/privacy/', '/media-kit/'];
const FLOORS = { performance: 80, accessibility: 95, 'best-practices': 90, seo: 90 };
const LABELS = { performance: 'Performance', accessibility: 'Accessibility', 'best-practices': 'Best practices', seo: 'SEO' };
const RUNS = 2; // performance moves between runs; the best of two is kept

const args = process.argv.slice(2);
const opt = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);

function lighthouse(url) {
    const out = path.join(os.tmpdir(), `lh-${Date.now()}.json`);
    execFileSync('lighthouse', [url, '--quiet', '--output=json', `--output-path=${out}`,
        `--only-categories=${Object.keys(FLOORS).join(',')}`,
        '--chrome-flags=--headless=new --no-sandbox --disable-gpu'], { stdio: ['ignore', 'ignore', 'inherit'], timeout: 180000 });
    const lhr = JSON.parse(fs.readFileSync(out, 'utf8'));
    fs.unlinkSync(out);
    const scores = {};
    for (const key of Object.keys(FLOORS)) {
        const c = lhr.categories[key];
        scores[key] = c && c.score != null ? Math.round(c.score * 100) : null;
    }
    return scores;
}

function main() {
    const results = [];
    for (const page of PAGES) {
        const url = BASE + page;
        let best = null;
        for (let i = 0; i < RUNS; i++) {
            try {
                const s = lighthouse(url);
                best = best ? Object.fromEntries(Object.keys(FLOORS).map((k) => [k, Math.max(best[k] ?? -1, s[k] ?? -1)])) : s;
            } catch (e) {
                console.log(`::warning::${url}: Lighthouse run ${i + 1} failed: ${e.message.split('\n')[0]}`);
            }
        }
        results.push({ page, scores: best });
        console.log(`${page} ${best ? JSON.stringify(best) : 'no score'}`);
    }

    const under = [];
    const rows = results.map(({ page, scores }) => {
        if (!scores) { under.push(`${page}: no Lighthouse score`); return `| ${page} | – | – | – | – |`; }
        const cells = Object.keys(FLOORS).map((k) => {
            const v = scores[k];
            if (v == null || v < 0 || v < FLOORS[k]) { under.push(`${page}: ${LABELS[k]} ${v == null || v < 0 ? '–' : v} (floor ${FLOORS[k]})`); return `❌ ${v == null || v < 0 ? '–' : v}`; }
            return `${v}`;
        });
        return `| ${page} | ${cells.join(' | ')} |`;
    });

    const md = [
        `## Site quality ${new Date().toISOString().slice(0, 10)} (Lighthouse, mobile)`,
        '',
        `| Page | ${Object.values(LABELS).join(' | ')} |`,
        `|---|${Object.keys(FLOORS).map(() => '---').join('|')}|`,
        ...rows,
        '',
        `Floors: ${Object.keys(FLOORS).map((k) => `${LABELS[k]} ${FLOORS[k]}`).join(', ')}. Best of ${RUNS} runs per page.`,
        '',
        under.length ? `**Under a floor:**\n${under.map((u) => `- ${u}`).join('\n')}` : 'Every score is at or above its floor.',
    ].join('\n');

    if (opt('--md')) fs.writeFileSync(opt('--md'), `${md}\n`);
    if (opt('--json')) fs.writeFileSync(opt('--json'), `${JSON.stringify({ date: new Date().toISOString(), floors: FLOORS, results }, null, 2)}\n`);
    console.log(md);
    process.exit(under.length ? 1 : 0);
}

try { main(); } catch (e) { console.log(`::error::${e.message}`); process.exit(2); }
