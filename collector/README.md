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
4. From 9 AM it grades every Hard Rock NBA, NHL and NFL player prop saved the day before: overs and unders,
   main and alternate lines, priced from the last snapshot before each game started. The graded file
   (`date_graded-sport.json.gz`) goes on the release, and running hit rates by sport, prop, side and price band
   stay in `collector/state/ledger/totals.json`. Retried every 3 hours, 4 tries at most.

Sources:

- Prices: Linemate's public feed. "Edge" compares Hard Rock with the no-vig consensus of the other books
  (exchanges count double), since Pinnacle isn't in Linemate's feed.
- NHL scores, box scores, ice time and defense ranks: the NHL's own public feed (api-web.nhle.com).
- NFL scores, player stats and defense ranks: nflverse open data (CC-BY-4.0), updated once a day.
- NBA player history and results: ESPN's player game logs, with ESPN player ids from Wikidata (CC0).
  ESPN's scoreboards refuse calls from GitHub, so they aren't used.
- NBA defense ranks: built from those same game logs, as what each team allows per player who played
  20+ minutes against it. It grows as more players' logs are read.
- Injuries: Sleeper's free player list (no key; its docs allow non-commercial use and ask for one pull a
  day), read once each morning before the picks. Out, IR, Doubtful and the like are never picked;
  Questionable and GTD stay, with a note. Every run also flags a posted prop that Hard Rock stopped pricing,
  which the app shows as not on Hard Rock.

State lives in `collector/state` (one file per day of picks and grades, plus defense totals and ids).
