# ParlayBOT collector

A free GitHub Actions job (`.github/workflows/collector.yml`, every 30 minutes) that refills
`parlay/data.json`, the one file the ParlayBOT app reads, in the same shapes Grok used to write.
No AI and no paid services.

What each run does:

1. Three times a day (7 AM, 1 PM and 6 PM Eastern) it saves Linemate's whole board for every sport,
   every market and every book, as gzipped files on a monthly GitHub release (`linemate-YYYY-MM`).
2. At 7 AM it builds Leg Day, Edge and POTD; at 10 AM +100 and +250, using the old app's rules
   (`collector/lib/pickers.mjs`). After a POTD or +100 settles, the next one in the chain is built.
3. It records closing prices and grades every pick, then updates the records in `parlay/data.json`.

Sources:

- Prices: Linemate's public feed. "Edge" compares Hard Rock with the no-vig consensus of the other books
  (exchanges count double), since Pinnacle isn't in Linemate's feed.
- NHL scores, box scores, ice time and defense ranks: the NHL's own public feed (api-web.nhle.com).
- NFL scores, player stats and defense ranks: nflverse open data (CC-BY-4.0), updated once a day.
- NBA player history and results: ESPN's player game logs, with ESPN player ids from Wikidata (CC0).
  ESPN's scoreboards refuse calls from GitHub, and no free NBA defense source answers, so NBA +250 legs
  skip the defense-rank check.

State lives in `collector/state` (one file per day of picks and grades, plus defense totals and ids).
