// === tools/check-updates.js ===
// Checks updates.json before it is merged (run by .github/workflows/check-updates.yml on
// pull requests). No dependencies. Exit code 1 on an error; warnings never fail the run.
// Rules (project instructions 6, 7, 13): every entry has date, displayDate, content and
// tags; date is YYYY-MM-DDTHH:MM:SS (Athens time) and displayDate says the same day and
// time in Greek; content is at most 280 characters including exactly one link; at most 5
// emoji tags. Unknown tags and an order that is not newest first are only warnings.
// Usage: node tools/check-updates.js [path-to-updates.json]
// tools/collect-feeds.js uses the same rules through checkEntry() (require this file).

const fs = require('fs');
const path = require('path');

const MAX_CHARS = 280;
const MAX_TAGS = 5;
// Fixed project emoji (instruction 7), compared without the variation selector U+FE0F.
const KNOWN_TAGS = ['🌙', '🎚', '⛰', '🧭', '🧰', '📚', '👤', '❄', '🧸', '🪶', '🏴‍☠', '🎧', '🎲'];
const MONTHS = ['Ιανουαρίου', 'Φεβρουαρίου', 'Μαρτίου', 'Απριλίου', 'Μαΐου', 'Ιουνίου',
    'Ιουλίου', 'Αυγούστου', 'Σεπτεμβρίου', 'Οκτωβρίου', 'Νοεμβρίου', 'Δεκεμβρίου'];

const bare = (t) => String(t).replace(/\uFE0F/g, '');
const chars = (s) => Array.from(s).length; // code points, as the routines count them

// Checks one entry; returns { errors, warnings } as lists of messages.
function checkEntry(u) {
    const errors = [];
    const warnings = [];
    const err = (m) => errors.push(m);
    const warn = (m) => warnings.push(m);
    if (!u || typeof u !== 'object' || Array.isArray(u)) { err('not an object'); return { errors, warnings }; }

    for (const k of ['date', 'displayDate', 'content']) {
        if (typeof u[k] !== 'string' || !u[k].trim()) err(`"${k}" is missing or empty`);
    }
    if (!Array.isArray(u.tags) || u.tags.length === 0) err('"tags" must be a non-empty array');
    const extra = Object.keys(u).filter((k) => !['date', 'displayDate', 'content', 'tags'].includes(k));
    if (extra.length) warn(`unexpected field(s): ${extra.join(', ')}`);

    if (typeof u.date === 'string') {
        const m = u.date.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/);
        if (!m) {
            err(`date "${u.date}" is not YYYY-MM-DDTHH:MM:SS`);
        } else {
            const [, y, mo, d, h, mi] = m;
            const dt = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi));
            if (dt.getUTCMonth() !== +mo - 1 || dt.getUTCDate() !== +d || +h > 23 || +mi > 59) {
                err(`date "${u.date}" is not a real date`);
            } else if (typeof u.displayDate === 'string') {
                const want = `${+d} ${MONTHS[+mo - 1]} ${y}, ${h}:${mi}`;
                if (u.displayDate !== want) err(`displayDate "${u.displayDate}" should be "${want}"`);
            }
        }
    }

    if (typeof u.content === 'string') {
        const n = chars(u.content);
        if (n > MAX_CHARS) err(`content has ${n} characters (at most ${MAX_CHARS}, link included)`);
        const links = u.content.match(/https?:\/\/\S+/g) || [];
        if (links.length !== 1) err(`content has ${links.length} links (exactly one)`);
    }

    if (Array.isArray(u.tags)) {
        if (u.tags.length > MAX_TAGS) err(`${u.tags.length} tags (at most ${MAX_TAGS})`);
        u.tags.forEach((t) => {
            if (typeof t !== 'string' || !t.trim()) err('a tag is empty or not text');
            else if (!KNOWN_TAGS.includes(bare(t))) warn(`tag "${t}" is not one of the fixed project emoji`);
        });
        if (new Set(u.tags.map(bare)).size !== u.tags.length) warn('a tag appears twice');
    }
    return { errors, warnings };
}

module.exports = { checkEntry, KNOWN_TAGS, MONTHS, MAX_CHARS, chars };

if (require.main === module) main();

function main() {
const file = process.argv[2] || path.join(__dirname, '..', 'updates.json');
const errors = [];
const warnings = [];
let data;
try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
} catch (e) {
    console.log(`::error file=updates.json::not valid JSON: ${e.message}`);
    process.exit(1);
}

if (!data || !Array.isArray(data.updates)) {
    console.log('::error file=updates.json::expected an object with an "updates" array');
    process.exit(1);
}

data.updates.forEach((u, i) => {
    const where = `entry ${i + 1}` + (u && u.date ? ` (${u.date})` : '');
    const r = checkEntry(u);
    r.errors.forEach((m) => errors.push(`${where}: ${m}`));
    r.warnings.forEach((m) => warnings.push(`${where}: ${m}`));
});

const dates = data.updates.map((u) => (u && u.date) || '');
for (let i = 1; i < dates.length; i++) {
    if (dates[i] > dates[i - 1]) { warnings.push(`entry ${i + 1} (${dates[i]}) is newer than the one above it: new entries go at the top`); break; }
}
const seen = new Set();
data.updates.forEach((u, i) => {
    const key = u && `${u.date}|${u.content}`;
    if (seen.has(key)) warnings.push(`entry ${i + 1} is a duplicate`);
    seen.add(key);
});

warnings.forEach((w) => console.log(`::warning file=updates.json::${w}`));
errors.forEach((e) => console.log(`::error file=updates.json::${e}`));
console.log(`${data.updates.length} entries checked: ${errors.length} error(s), ${warnings.length} warning(s).`);
process.exit(errors.length ? 1 : 0);
}
