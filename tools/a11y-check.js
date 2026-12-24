#!/usr/bin/env node
// Local accessibility check for koulaxizis.gr with axe-core and Playwright.
// Serves the repo on 127.0.0.1, opens every page in Chromium (desktop and phone,
// light and dark) and runs axe-core against WCAG 2.1 A/AA. Nothing is sent anywhere:
// axe-core is injected only into the test browser, never shipped to visitors.
//
// Usage: node tools/a11y-check.js [--json report.json] [--strict]
//   needs: npm install --no-save axe-core playwright (or a preinstalled Playwright)
// Exit code: 1 when a "serious" or "critical" violation is found (or any with --strict).
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PAGES = ['/', '/card/', '/support/', '/work-with-me/', '/privacy/', '/media-kit/', '/404.html'];
const VIEWS = [
  { name: 'desktop-light', viewport: { width: 1280, height: 800 }, colorScheme: 'light' },
  { name: 'desktop-dark', viewport: { width: 1280, height: 800 }, colorScheme: 'dark' },
  { name: 'phone-dark', viewport: { width: 375, height: 740 }, colorScheme: 'dark', isMobile: true, hasTouch: true },
];
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.xml': 'application/xml', '.jpg': 'image/jpeg' };

const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const strict = args.includes('--strict');

function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let file = path.join(ROOT, p);
    if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

(async () => {
  const { chromium } = require('playwright');
  const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const results = [];
  let blocking = 0;
  for (const view of VIEWS) {
    const { name, ...opts } = view;
    // bypassCSP only lets the test inject axe; the site's own CSP stays as it is.
    const ctx = await browser.newContext({ ...opts, bypassCSP: true, serviceWorkers: 'block', reducedMotion: 'reduce' });
    for (const p of PAGES) {
      const page = await ctx.newPage();
      await page.route(u => !u.href.startsWith(base), r => r.abort()); // no outside requests
      await page.goto(base + p, { waitUntil: 'networkidle' });
      await page.addScriptTag({ content: axeSource });
      const r = await page.evaluate(tags => window.axe.run(document, { runOnly: { type: 'tag', values: tags } }), TAGS);
      for (const v of r.violations) {
        const bad = strict || v.impact === 'serious' || v.impact === 'critical';
        if (bad) blocking++;
        results.push({ page: p, view: name, id: v.id, impact: v.impact, help: v.help, url: v.helpUrl,
          nodes: v.nodes.slice(0, 5).map(n => ({ target: n.target.join(' '), summary: n.failureSummary })) , count: v.nodes.length });
      }
      await page.close();
    }
    await ctx.close();
  }
  await browser.close();
  server.close();

  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2));
  if (!results.length) { console.log(`axe-core: no WCAG 2.1 AA violations on ${PAGES.length} pages x ${VIEWS.length} views`); return; }
  for (const v of results) {
    console.log(`[${v.impact}] ${v.page} (${v.view}) ${v.id}: ${v.help} — ${v.count} element(s)`);
    for (const n of v.nodes) console.log(`    ${n.target}`);
  }
  console.log(`\n${results.length} violation group(s), ${blocking} blocking`);
  process.exitCode = blocking ? 1 : 0;
})().catch(e => { console.error(e); process.exit(2); });
