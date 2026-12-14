set -x
# Probe: NBA players with no ESPN id in the Wikidata map (Dec 13 grade). Nothing here touches main.
git show origin/main:collector/state/ids/nba-espn.json > collector/state/ids/nba-espn.json 2>/dev/null || git fetch -q origin main && git show origin/main:collector/state/ids/nba-espn.json > collector/state/ids/nba-espn.json
node collector/probe/nba-ids.mjs
