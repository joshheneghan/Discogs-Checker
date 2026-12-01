# Data Plan

## Context provenance
- `Go on to discogs, pull my entire collection in to an app with the same filters as discogs, I want to be able to mark on there when I last listened to a record/cd/cassette, I then want to be able to sort on that as well` (verbatim user request; drives the browser, filters, last-listened marking and sorting)
- `at like 3pm each day ... note down the prices on discogs and record that somewhere so I can see the individual price fluctuations and my collection fluctuation over time` (verbatim user request; drives daily price snapshots, per-item history and collection-value chart)
- `Yeah don't worry about the browser, it's on public, you can pull the prices publicly` (user statement; collection/prices come from the public Discogs API, no browser needed)
- `Every Saturday, check if I I've added anything new and add it to the app as well` (user statement; drives the Saturday sync action and schedule)
- `My discogs is josh_heneghan` (user statement; the public username used for all API calls)
- Build details from parent: seed data already pulled to /home/hatch/workspace/discogs/seed-collection.json (895 items) with fields release_id, instance_id, title, artist, labels, year, genres, styles, formats, cover_image, thumb, master_id, date_added, discogs_url; seed via a seedcollection action importing all 895 exactly as filed.

## Tested sources
### Discogs public API — collection endpoint
**Used by**: seed verification, syncNewItems action (Saturday refresh)
**Test command**: `curl -s -A "MuseDiscogs/1.0" "https://api.discogs.com/users/josh_heneghan/collection/folders/0/releases?per_page=2&page=1&sort=added&sort_order=desc"`
**Sample output**: pagination {items: 895, pages: 448 at per_page=2}; releases[0] id 38942206, instance_id 2202933268, date_added 2026-11-09, basic_information matching seed item 1 (Royal Blood — Dead Company). Confirms public, no auth.
**Processing**: sync pages at per_page=100 sorted added desc; compare instance_id against stored items; insert only new instances, mapping basic_information to the seed field shape (artist name cleaned of trailing disambiguation numbers as in the seed).

### Discogs public API — release endpoint (prices)
**Used by**: fetchDailyPrices action (daily 3pm refresh)
**Test command**: `curl -s -A "MuseDiscogs/1.0" "https://api.discogs.com/releases/249504?currency=GBP"` then parsed for lowest_price/num_for_sale
**Sample output**: {id: 249504, lowest_price: 0.65, num_for_sale: 121} in GBP.
**Processing**: per stored release_id, GET /releases/{id}?currency=GBP, pace ~2.5s apart (unauthenticated limit 25/min), stop immediately on HTTP 429 keeping partial results, then upsert into price_history keyed (release_id, date). The /users/josh_heneghan/collection/value endpoint is NOT used (needs auth, 403).

### Seed file /home/hatch/workspace/discogs/seed-collection.json
**Used by**: seedcollection action (post-submit import of all 895 items)
**Test command**: `python3 -c json.load + counters`
**Sample output**: 895 items; formats Vinyl 531, CD 373, All Media 19, CDr 13, Box Set 10, Cassette 9, DVD 6, Flexi-disc 3, File 1; top genres Rock 731, Pop 245, Electronic 105; years 1957–2026; 6 items with no cover image; 4 duplicate release_ids (multiple physical instances — items are keyed by instance_id, prices by release_id).
**Processing**: seedcollection reads the file server-side? No — the action accepts the items array as its request payload (parent/daemon passes the file contents) OR the build embeds the JSON as a server asset; handler inserts any instance_id not already present (idempotent), storing labels/genres/styles/formats as JSON text.

### Initial price snapshot /home/hatch/workspace/discogs/prices-2026-12-01.json
**Used by**: recordprices action ingestion when the parent's fetch finishes
**Sample output**: shape {"<release_id>": {"lowest_price": GBP number, "num_for_sale": int, "checked_at": ISO timestamp}} per build details.
**Processing**: recordprices upserts each entry into price_history on (release_id, date) where date = date part of checked_at; re-runs never duplicate.

## Imagery
Cover art comes from each item's own Discogs thumb/cover_image URLs (i.discogs.com) stored in the seed — real artwork for real records, rendered directly; the 6 items without covers get a clean text-only tile. No generated or stock imagery.

## Long-term data behavior
- **Refresh policy**: Daily 3pm space_action runs fetchDailyPrices (paced Discogs release calls, ~40 min for 895 items, partial-safe on 429). Every Saturday a space_action runs syncNewItems. recordprices ingests externally fetched snapshots (initial 2026-12-01 snapshot) on demand.
- **Growth**: items table grows only via seed (895) and Saturday sync of genuinely new Discogs additions. price_history grows ~895 rows/day (one per release per day, upserted).
- **Ordering**: default browse sort is date added desc (matches Discogs); user-selectable sorts include artist, title, year, last listened (recent first / longest-ago first, never-listened grouped separately), and latest lowest price.
- **Time semantics**: last_listened is a user-set calendar date (nullable = never listened). Price rows are date-keyed by the Europe/London date of checked_at. Collection total for a date = sum over stored items (instances) of that date's lowest_price for their release_id.

## Rejected approaches
- **Tried**: Discogs /users/{username}/collection/value endpoint for totals
  **Why rejected**: requires auth, returns 403 unauthenticated; totals are computed from per-release lowest_price instead, and labelled honestly as lowest for-sale price, not a Discogs estimated value.
- **Tried**: Browser-based scraping of the user's Discogs pages
  **Why rejected**: user confirmed the collection is public; the public API covers collection and prices without a browser.
