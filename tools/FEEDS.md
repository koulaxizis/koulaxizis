# FEEDS-1: project feeds into the koulaxizis.gr «Ενημερώσεις»

Approved by Chris on 2026-12-24. Each project of Chris publishes a Greek RSS feed of its
own news. `tools/collect-feeds.js` (workflow `collect-feeds.yml`, no AI model) reads the
feeds listed in `tools/feed-sources.json` and opens one pull request, `feeds/updates`,
with the new entries for `updates.json`. The form of the feed on koulaxizis.gr does not
change, and nothing is published without Chris's yes.

## How an item becomes an update

1. The project publishes an item in its Greek feed (for example `whatsnew/el.xml`).
2. Twice a day (07:13 and 19:13 Athens) the workflow keeps the items that are new: newer
   than `since`, younger than `maxAgeDays`, not in `tools/feeds-seen.json`, not in a
   declined PR, and not matching a skip pattern (Ko-fi always).
3. Each item becomes one entry: its `<kx:summary>` when it has one, otherwise the
   source's `template` with the item title and the source link. It must pass
   `tools/check-updates.js` (at most 280 characters with exactly one link, fixed emoji).
4. The workflow rebuilds `feeds/updates` from `main` (entries, footer version +0.01,
   `rotate-updates.js`, `generate-rss.js`) and opens or updates one PR labelled
   `feed-updates`, assigned to Chris.
5. Approval, during the trial (`"mode": "propose"`):
   - Chris merges the PR (one tap in the GitHub app), or the daily updates routine shows
     its items on its one card and merges it on «Έγκριση όλων»;
   - closing it without merging declines its items for good;
   - a correction is an edit of `updates.json` on the PR branch before the merge.
6. After the trial, on Chris's word only, `"mode": "auto"` merges the PR as soon as the
   checks inside the workflow pass.

## What a project feed must offer

- RSS 2.0, UTF-8, Greek (`<language>el</language>`), public, no login.
- Every `<item>` has `<title>`, `<link>`, `<pubDate>` (RFC 822) and a stable `<guid>`:
  a guid never changes and is never reused, or the item comes again.
- Optional short text for koulaxizis.gr in the namespace
  `xmlns:kx="https://koulaxizis.gr/ns/updates"`: `<kx:summary>…</kx:summary>`, Greek,
  at most 280 characters including exactly one link. Without it the title is used, so
  the title must read on its own: «NULL JSFX 4.7: Visualizer, θόρυβος από τις παύσεις».
- Only news a visitor notices: releases, new tools, new books, events. Never tests, CI,
  docs, version bumps, internal changes, Ko-fi, prices or private client details.

## Writing rules shared by all projects

- Greek, plain, impersonal or first person, no hype, few words; «beta» stays «beta».
- Never invent numbers, dates or features.
- One item per release; several small changes of one day go into one item.
- Fixed emoji (instruction 7), at most 5 per entry: 🌙 Noxpress, 🎚️ NULL JSFX, ⛰️ orOS,
  🧭 Waymark, 🧰 Soffitta, 📚 Γλαρόλυκοι, 👤 koulaxizis.gr, ❄️ Frigoplus, 🧸 TheBabyLand,
  🪶 Lexifly, 🏴‍☠️ Pmail, 🎧 Audio Works, 🎲 Tablo. The source's `tags` in
  `feed-sources.json` set them.
- The Greek text is approved first; each project writes its English texts on its own site.

## Adding a project

Add a source to `tools/feed-sources.json` in a PR: `id` (never changes), `name`, `url`,
`tags`, optional `link` (the link used in the entry instead of the item's own),
`template` (`{title}`, `{link}`) and `skip` (patterns, case-insensitive). Test with
`DRY_RUN=1 node tools/collect-feeds.js`, which prints the entries and writes nothing.
