# Discovery quick wins: Event markup, events.json, iCal feed, llms.txt

## Context

Everything the site knows is rendered into one HTML page, so the only way
anything other than a browser can use the directory is by scraping
`index.html`. Four build-time outputs fix that, and they all come from data
the build already has:

| Output | Who it's for |
|---|---|
| schema.org `Event` JSON-LD in `index.html` | search engines (Google event results), link unfurlers, LLM crawlers |
| `/events.json` | anyone building on the data: bots, other sites, Slack integrations |
| `/calendar.ics` | people. Subscribe once and every group's next event shows up in their calendar |
| `/llms.txt` | LLM agents and answer engines, as a plain-Markdown summary of the directory |

The sources are the `meetups` content collection (13 groups, always complete)
and `src/data/next-events.generated.json` (gitignored, written by `prebuild`,
partial by design, **one upcoming event per source**).

Constraints this plan keeps to:

- **No new runtime and no new fetch.** Every output is a static Astro endpoint
  or static markup. Nothing in the browser changes.
- **Contributing a meetup still means adding one YAML file.** No new fields are
  *required*. New outputs pick up a new group automatically.
- **No new dependency.** The iCal serializer is roughly 60 lines and easier to
  test than to vet a library for.

## GitHub Pages review

The site is a static artifact published by `actions/deploy-pages`, so
nothing here can set a header, run code at request time or redirect. That
shapes each output:

- **Content-Type comes from the file extension only.** Pages maps `.json` →
  `application/json`, `.txt` → `text/plain` and `.ics` → `text/calendar` from
  its MIME table. So every endpoint must be emitted *with* its extension
  (`src/pages/events.json.ts` → `dist/events.json`), and the `Response` header
  an Astro endpoint sets is ignored in production: it only matters under
  `astro dev`. `scripts/serve-dist.mjs` is taught the same three types so the
  Playwright suite sees what Pages serves. A Pages MIME change can't be
  caught in CI, so the live monitor checks the published `Content-Type` of
  `events.json` (the feed other code depends on). It's one check in one PR,
  rather than one per feed, so the feature PRs don't all edit the same lines
  of `check-live-site.mjs`.
- **No Jekyll.** The artifact upload bypasses Jekyll, so `llms.txt` and any
  dotfile- or underscore-prefixed path are published as-is.
- **CORS is already open.** Pages sends `Access-Control-Allow-Origin: *`, so
  `events.json` is fetchable from other sites' browsers with no work, and
  there's nothing to lock down: it is public data.
- **Caching is `max-age=600`**, which can't be changed. That's fine against a
  daily rebuild. iCal clients set their own cadence, so the calendar asks for
  12h (`REFRESH-INTERVAL`) and Google ignores that anyway (it polls roughly
  every 12–24h).
- **HTTPS is enforced at the apex**, so `webcal://` links cost a calendar app
  one redirect (`http` → `https`). Apple and Google Calendar both follow it.
  The footer therefore offers `webcal://` for one-click subscribe *and* a
  plain `https://` link (for Outlook web and "copy the URL").
- **Freshness is the daily build.** Every output is a snapshot at build time
  (06:00 UTC cron), so between builds it can list an event that has already
  started that day. The HTML page hides those client-side; the feeds can't.
  That's acceptable for a calendar (the event is in the past in the user's
  view anyway) and harmless in JSON, which carries `generated` so consumers
  can filter.
- **One page, one canonical URL.** The JSON-LD belongs on `/` only, and the
  feeds advertise themselves with `<link rel="alternate">` in the head of `/`.

## Decisions taken

The three open decisions were resolved with the recommended options:
locality fallback for location (`Nottingham, GB`), `PT2H` with a "not
published" note when the end time is unknown, and a footer "Subscribe to the
calendar" link.

## Delivery: one PR per feature

1. **Groundwork** (this branch): `src/lib/events.ts` (pure, unit-tested:
   validates the scraped data, drops past events, joins to meetups),
   `src/data/events.ts` (the Astro reader), `index.astro` switched to it,
   `serve-dist.mjs` MIME types. It also hardens the existing cards: event URLs
   from feeds are now restricted to http(s).
2. `/events.json` (+ monitor check, README section)
3. `/llms.txt`
4. `/calendar.ics` (+ footer link)
5. schema.org JSON-LD (+ `BaseLayout` head slot)
6. Fetcher captures `end` / `location`. This is independent and based on
   `main`.

PRs 2–5 are based on the groundwork branch and retarget to `main` once it
merges. None of them bumps `package.json`: bump once, in whichever lands last,
to cut a single release.

## 0. Shared groundwork

### 0a. One loader for event data

`index.astro` currently reads `next-events.generated.json` itself, and it does
so twice in spirit: once for each card's `nextEvents` and once to flatten and
sort for the hero. Four new consumers would mean four copies, so lift the
reading out into **`src/data/events.ts`**:

```ts
export interface NextEvent { title: string; url: string; date: string; end?: string; location?: EventLocation }
export interface EventLocation { name?: string; address?: string; online?: boolean }

/** Raw map keyed by meetup slug; {} when the file is missing (astro dev with no prior build). */
export async function loadNextEvents(): Promise<Record<string, NextEvent[]>>

/** Meetups sorted en-GB by name, the order index.astro already uses. */
export async function loadMeetups(): Promise<CollectionEntry<'meetups'>[]>

/** Every upcoming event joined to its group, soonest first, with already-started events dropped. */
export async function loadUpcomingEvents(now = new Date()): Promise<UpcomingEvent[]>
```

Then switch `index.astro` over to it. That is a pure refactor and should be
committed alone, so a regression is easy to bisect. The existing Playwright
hero and card tests cover it.

`loadUpcomingEvents` filters out events with `date <= now` at build time. The
fetcher already drops past events, but this makes the outputs correct even
when the generated file is stale (for example, a local build from yesterday's
JSON).

### 0b. Capture end time and venue in the fetcher (small, recommended)

Today each event is only `{ title, url, date }`. That is enough for
events.json and llms.txt, but it leaves two gaps:

- **iCal** without `DTEND` produces a zero-length event, which Google Calendar
  and Apple Calendar render as a sliver.
- **schema.org `Event`** needs `location` for Google's event rich results.
  Without it the markup is still valid and still useful to other consumers,
  but it won't earn the rich result.

All three sources already hand us this data in the responses we parse, so no
extra requests are needed:

| Source | End | Location |
|---|---|---|
| meetup.com | `endDate` in the same JSON-LD block we read `startDate` from | `location` in that same block (`Place` / `VirtualLocation`) |
| Luma | `DTEND` in the iCal feed already being parsed | `LOCATION` in the iCal feed |
| Eventbrite | `basicInfo.endDate` (series caveat: only trust it when not `isSeries`) | `basicInfo.venue` / `isOnline` in `__NEXT_DATA__` |

Write both as **optional** keys (`end`, `location`). Existing consumers
(`MeetupCard`, `NextUpHero`, `check-live-site.mjs`) ignore unknown keys, so
nothing else changes. If a source doesn't give them, leave them out and don't
invent values. The fallbacks are described under each output below.

Since this touches the network-facing fetcher, ship it as its own commit and
check the `[next-events]` step summary on the next deploy.

## 1. schema.org Event markup

**Where:** one `<script type="application/ld+json">` in `<head>`, built in
`index.astro` and passed into `BaseLayout` through a new
`<slot name="head" />` placed just before `</head>`. A slot keeps
`BaseLayout` generic and leaves the door open for other pages to add head
content.

**Shape:** a single `@graph`:

```jsonc
{
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", "@id": "https://nottingham.digital/#site", "name": "Nottingham Digital", "url": "https://nottingham.digital/" },
    // one per meetup, always present (from the collection)
    { "@type": "Organization", "@id": "https://nottingham.digital/#codebar",
      "name": "Codebar", "url": "https://codebar.io", "description": "<summary>",
      "sameAs": ["<links[].url>…"] },
    // one per upcoming event (partial coverage)
    { "@type": "Event", "name": "<title>", "url": "<event url>",
      "startDate": "<ISO>", "endDate": "<ISO, only if known>",
      "eventStatus": "https://schema.org/EventScheduled",
      "eventAttendanceMode": "https://schema.org/OfflineEventAttendanceMode", // or Online/Mixed when known
      "location": { … },
      "organizer": { "@id": "https://nottingham.digital/#codebar" } }
  ]
}
```

- Fragment ids: the slug (`#<meetup.id>`). This needs **no** change to
  `MeetupCard`. The cards' `h-card` microformats stay as they are, and the
  JSON-LD doesn't contradict them.
- **Location fallback** when the fetcher had none: a `Place` with
  `address: { addressLocality: "Nottingham", addressCountry: "GB" }`. That is
  as much as the contributor guide already guarantees ("Nottingham or the
  immediate area"). It's truthful, but Google may still decline rich results
  for it. *Decision for the maintainer:* accept the locality fallback, or emit
  no `location` at all. I recommend the fallback.
- **Escaping:** render with `set:html={JSON.stringify(graph).replace(/</g, '\\u003c')}`
  so a summary containing `</script>` can't break out. Put the graph builder
  in `src/data/structured-data.ts` as a pure function, so vitest can test it
  without Astro.

## 2. `/events.json`

**`src/pages/events.json.ts`**, a static endpoint
(`export const GET: APIRoute`). It emits `dist/events.json` whatever
`build.format` is set to.

```jsonc
{
  "version": 1,
  "generated": "<build ISO time>",
  "home_page_url": "https://nottingham.digital/",
  "groups": [
    { "id": "codebar", "name": "Codebar", "url": "…", "events_url": "…",
      "summary": "…", "notes": "…", "cadence": "2nd Tuesday of the month",
      "category": "tech", "links": [ { "label": "…", "url": "…" } ] }
  ],
  "events": [
    { "title": "…", "url": "…", "start": "<ISO>", "end": "<ISO|omitted>",
      "location": { … } /* omitted if unknown */, "group": "codebar" }
  ]
}
```

- **Groups as well as events.** Groups are the half with complete coverage, so
  a consumer gets the whole directory from one URL. `events` is sorted soonest
  first; `groups` uses the site's en-GB name order.
- `version: 1` is there so the shape can change later without breaking
  consumers silently. Document the shape in a short section of `README.md`.
- GitHub Pages already serves `Access-Control-Allow-Origin: *`, so other sites
  can fetch it from the browser with no extra work.
- Not JSON Feed. JSON Feed is a blog format, and events don't map onto
  `items` cleanly. A plain documented shape is more useful here.

## 3. `/calendar.ics`

**`src/lib/ical.ts`**: a pure serializer, `toICalendar(events, { now })`,
that returns a string. The endpoint at **`src/pages/calendar.ics.ts`** just
calls `loadUpcomingEvents()` and returns
`new Response(ics, { headers: { 'Content-Type': 'text/calendar; charset=utf-8' } })`.
That header only matters in dev; GitHub Pages decides the header itself from
the `.ics` extension.

RFC 5545 details that are easy to get wrong, each of which needs a unit test:

- `\r\n` line endings throughout.
- Lines **folded at 75 octets** (counted as UTF-8 bytes, not characters, so
  summaries with emoji or `é` don't break), with continuation lines starting
  with a single space.
- Text escaping of `\` `;` `,` and newlines in `SUMMARY`, `DESCRIPTION` and
  `LOCATION`.
- **Stable `UID`** = `<sha1(event url + start)>@nottingham.digital`. It has to
  survive rebuilds so subscribed calendars update the event instead of
  duplicating it. URL alone isn't enough, because an Eventbrite series reuses
  one URL for every occurrence.
- `DTSTART`/`DTEND` in UTC (`20261215T183000Z`). That avoids shipping a
  `VTIMEZONE` block, and clients display the time in local time.
- `DTSTAMP` = build time (required).
- **No end time known:** emit `DURATION:PT2H` and say "End time not published"
  in `DESCRIPTION`. A zero-length event is worse for the reader than a clearly
  labelled guess. *Decision for the maintainer:* 2h, or leave the end out.
- Calendar headers: `PRODID:-//Nottingham Digital//Events//EN`,
  `X-WR-CALNAME:Nottingham Digital`, `X-WR-CALDESC`, `X-WR-TIMEZONE:Europe/London`,
  `REFRESH-INTERVAL;VALUE=DURATION:PT12H` and `X-PUBLISHED-TTL:PT12H`. The site
  rebuilds daily, so asking clients to poll more often than that buys nothing.
- `SUMMARY` = `"<Group>: <event title>"`, unless the title already starts with
  the group's name. Meetup titles often do, and this avoids
  "Codebar: Codebar Workshop".
- `URL` and `DESCRIPTION` carry the event link plus the group's summary.
  `CATEGORIES` carries the category label.

**Surfacing it:** a footer link "Subscribe to the calendar" pointing at
`webcal://nottingham.digital/calendar.ics`, with a plain `https://` link
beside it for "download", plus
`<link rel="alternate" type="text/calendar" href="/calendar.ics">` in the
head. Style it with existing footer link styles only, so no token or brand
change is involved.

**Known limitation:** the feed holds the *next* event per source, not a
schedule, so a subscriber sees roughly one event per group at a time and past
events drop out of their calendar when the next build runs. That's honest for
a first version. See Follow-ups.

## 4. `/llms.txt`

**`src/pages/llms.txt.ts`** produces Markdown following the llmstxt.org
convention (H1, blockquote summary, then H2 sections of link lists):

```md
# Nottingham Digital

> A directory of tech, design and ops meetups in Nottingham, UK. Rebuilt daily.
> Machine-readable data: /events.json (groups and upcoming events), /calendar.ics (iCal).

## Meetups

- [Codebar](https://codebar.io): Free coding workshops for … Meets: 2nd Tuesday of the month. Category: Tech.
- …

## Upcoming events

- 2026-12-15 18:30 (Europe/London) — [Codebar: December workshop](https://…)
- …

## Data

- [events.json](https://nottingham.digital/events.json): every group and known upcoming event, JSON
- [calendar.ics](https://nottingham.digital/calendar.ics): subscribable iCal feed
- [Add or edit a meetup](https://github.com/nottinghamdigital/nottinghamdigital.github.io/blob/main/contributor-guide.md)
```

- `notes` is included per group as well, because it carries booking and
  attendance rules that an agent shouldn't drop.
- Times are formatted in `Europe/London` with an explicit zone label, using
  the same `timeZone` option `MeetupCard` already uses.
- Leave out `llms-full.txt`. The whole site fits in `llms.txt`.

## 5. Tests

**vitest** (`tests/unit/`, no build and no browser):

- `ical.test.ts`: CRLF, folding at 75 *bytes* including a multibyte case,
  escaping, the UID staying stable across two calls with different `now`, the
  `PT2H` fallback, and the group-name prefix dedupe.
- `structured-data.test.ts`: `</script>` in a summary is escaped, `endDate` /
  `location` are omitted when unknown, `organizer` `@id`s resolve to an
  `Organization` in the graph.
- `events.test.ts`: `loadUpcomingEvents` drops past events and sorts soonest
  first (give it a fixture map rather than the real generated file).

**Playwright** (`tests/discovery.spec.ts`, against the built `dist/`). Event
data is live and partial, so assert *consistency* rather than counts, the same
way the existing "Past events" tests do:

- `/events.json` returns 200 and parses. `groups.length` equals the number of
  `#meetup-list > li` on the homepage. `events.length` equals the number of
  `li[data-event-date]` across the cards.
- `/calendar.ics` returns 200, starts with `BEGIN:VCALENDAR`, and has as many
  `BEGIN:VEVENT` as `events.length`.
- `/llms.txt` returns 200 and mentions every group name.
- The homepage JSON-LD parses, has one `Organization` per card and one `Event`
  per `li[data-event-date]`.

`scripts/serve-dist.mjs` must learn `.json` (`application/json`), `.ics`
(`text/calendar`) and `.txt` (`text/plain`), all with `; charset=utf-8`.
Otherwise the tests would see `application/octet-stream`, which GitHub Pages
never serves.

## 6. Monitoring

Add one cheap check to `scripts/check-live-site.mjs`: fetch
`/events.json` and fail if it's unreachable, unparseable, or its `groups`
count disagrees with the cards on the page. A broken endpoint would otherwise
be invisible, because nobody looks at it in a browser.

## 7. Housekeeping

- **Bump `package.json` to 2.2.0.** These are changes outside
  `src/content/meetups/**`, and the bump is what cuts the release.
- **CLAUDE.md:** describe the four outputs. Note that `events.json`'s shape is
  a public contract (versioned), that `src/data/events.ts` is the only reader
  of the generated file, and that `BaseLayout` now has a `head` slot.
- **README:** add a short "Use the data" section (events.json shape, calendar
  link).
- Don't run `astro check` in CI yet (it has 3 pre-existing errors), but the
  new `.ts` files must not add to that count.

## Commit order

1. Extract `src/data/events.ts` and point `index.astro` at it (refactor, no output change).
2. Add `serve-dist.mjs` MIME types, `/events.json` and its tests.
3. Add `/llms.txt` and its tests.
4. Add the `ical.ts` serializer with unit tests, then `/calendar.ics`, the footer link and the head `<link>`.
5. Add the `structured-data.ts` builder, the `BaseLayout` head slot and the JSON-LD, with tests.
6. Extend the fetcher with `end` / `location` (0b). This can land last: every output above already handles them being absent.
7. Add the monitor check, docs and the version bump.

Each commit is independently shippable. Steps 2–5 don't depend on each other
after step 1.

## Decisions needed

1. **Location fallback** for JSON-LD when the venue is unknown: Nottingham
   locality `Place` (recommended) or omit it.
2. **iCal end-time fallback:** `PT2H` with a "not published" note
   (recommended) or no end.
3. **Footer link wording and placement** for the calendar subscription.

## Out of scope / follow-ups

- **More occurrences per source.** This is the biggest lever on how useful the
  calendar and the JSON-LD are. A group can already contribute several events
  (an Eventbrite organiser's sibling series), but each source still yields only
  its *next* occurrence: the meetup.com and Luma fetchers see the full list and
  throw everything after the first away. Returning the next N (for example,
  everything in the next 60 days) is mostly a change to
  `fetch-next-events.mjs`. The hero must keep receiving the full list, since it
  promotes the next event itself as each one passes (guarded by "carries every
  upcoming event" in `tests/homepage.spec.ts`). Whether cards show every
  occurrence or cap them per source is a design call. It's worth its own plan.
- Per-category calendars (`/calendar/tech.ics`): trivial once the serializer
  exists, if anyone asks.
- `sitemap.xml` / `robots.txt`: the site is a single page, so the gain is
  marginal.
