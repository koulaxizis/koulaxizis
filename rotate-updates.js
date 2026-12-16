// === rotate-updates.js ===
// Keeps updates.json small: the newest KEEP updates stay there, older ones move to
// updates-archive.json (newest first). The home page loads the archive only when a
// visitor asks for older updates. Run by generate-rss.yml before the feed is built.
// Site quality check 2026-12-16: updates.json had grown from 15 KB to 47 KB and is
// downloaded again on every visit.

const fs = require('fs');
const path = require('path');

const KEEP = 30;
const updatesPath = path.join(__dirname, 'updates.json');
const archivePath = path.join(__dirname, 'updates-archive.json');

const byDateDesc = (a, b) => new Date(b.date) - new Date(a.date);
const keyOf = (u) => u.date + '|' + u.content;

const data = JSON.parse(fs.readFileSync(updatesPath, 'utf8'));
const updates = (data.updates || []).slice().sort(byDateDesc);

if (updates.length <= KEEP) {
    console.log(`updates.json has ${updates.length} updates (limit ${KEEP}): nothing to move.`);
    process.exit(0);
}

let archive = [];
if (fs.existsSync(archivePath)) {
    archive = JSON.parse(fs.readFileSync(archivePath, 'utf8')).updates || [];
}

const moved = updates.slice(KEEP);
const seen = new Set(archive.map(keyOf));
moved.forEach((u) => { if (!seen.has(keyOf(u))) archive.push(u); });
archive.sort(byDateDesc);

data.updates = updates.slice(0, KEEP);
fs.writeFileSync(updatesPath, JSON.stringify(data, null, 2) + '\n');
fs.writeFileSync(archivePath, JSON.stringify({ updates: archive }, null, 2) + '\n');
console.log(`Moved ${moved.length} updates to updates-archive.json (${archive.length} archived, ${KEEP} kept).`);
