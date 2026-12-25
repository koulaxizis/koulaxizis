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
3. Each item becomes one entry from its `<kx:summary>` (required, see below). It must pass
   `tools/check-updates.js` (at most 280 characters with exactly one link, fixed emoji).
4. The workflow rebuilds `feeds/updates` from `main` (entries, footer version +0.01,
   `rotate-updates.js`, `generate-rss.js`) and opens or updates one PR labelled
   `feed-updates`, assigned to Chris.
5. Approval, during the trial (`"mode": "propose"`):
   - Chris merges the PR (one tap in the GitHub app), or the daily updates routine shows
     its items on its one card and merges it on «Έγκριση όλων»;
   - closing it without merging declines its items for good;
   - a correction is an edit of `updates.json` on the PR branch before the merge.
6. The trial runs 60 days, until `trialEnds` (2027-02-23, Chris 2026-12-25): every item
   waits for Chris's yes, and his corrections are written down (see «Corrections») so the
   projects learn from them. From `trialEnds` the workflow merges the PR by itself as soon
   as its own checks pass. `"mode": "auto"` does the same earlier, only on Chris's word.

## Corrections during the trial

When Chris changes or declines an item, the daily updates routine notes it in
`Claude/Κοινό/shared/feeds/feeds-corrections.md` on the orOS disk, which every project reads: source, the text as offered,
the text as published or why it was declined. The project's own thread reads it and
writes its next feed items accordingly; a rule that keeps coming back goes into the
writing rules below.

## What a project feed must offer

- RSS 2.0, UTF-8, Greek (`<language>el</language>`), public, no login.
- Every `<item>` has `<title>`, `<link>`, `<pubDate>` (RFC 822) and a stable `<guid>`:
  a guid never changes and is never reused, or the item comes again.
- Required (Chris 2026-12-25): the text for koulaxizis.gr in the namespace
  `xmlns:kx="https://koulaxizis.gr/ns/updates"`: `<kx:summary>…</kx:summary>`, Greek,
  using the room up to 280 characters (the X/Twitter limit the feed follows), including
  exactly one link. An item without it is not offered: it waits, the run report says so,
  and it comes as soon as the feed adds the summary.
- Several releases on one day (for example many tools at once) go into ONE item with one
  summary, not one item each.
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

## Projects that are not feed sources

Never add these unless Chris says otherwise (the daily updates routine covers them):
- Frigoplus and TheBabyLand: no RSS at all, standing rule (Chris 2026-12-25), until the client asks.
- Tablo: out until Chris says its first games are published; its feed stays hidden until then.
- Γλαρόλυκοι: Cloudflare refuses GitHub's runners on the shop feed (#117).
The same list is kept as `notAdded` in `tools/feed-sources.json`.

## Adding a project

Add a source to `tools/feed-sources.json` in a PR: `id` (never changes), `name`, `url`,
`since` (the time it is added, so its older items are never offered),
`tags`, optional `link` (the link used in the entry instead of the item's own),
`template` (`{title}`, `{link}`) and `skip` (patterns, case-insensitive). Test with
`DRY_RUN=1 node tools/collect-feeds.js`, which prints the entries and writes nothing.
