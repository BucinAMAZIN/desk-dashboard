set -x
# Dry run of the collector on a copy of the app's file; outputs kept on this branch for checking.
mkdir -p collector/dev-out
cp parlay/data.json collector/dev-out/data.json
COLLECTOR_DATA=collector/dev-out/data.json COLLECTOR_STATE=collector/dev-out/state COLLECTOR_ARCHIVE=collector/dev-out/archive COLLECTOR_MAX_BOXES=400 \
  node collector/run.mjs 2>&1 | tee collector/dev-out/run.log | tail -150
ls -la collector/dev-out collector/dev-out/archive/* 2>/dev/null
node -e 'const d=JSON.parse(require("fs").readFileSync("collector/dev-out/data.json"));require("fs").writeFileSync("collector/dev-out/sections.json",JSON.stringify({generated:d.generated,today:d.today,edge:d.edge,legday:d.legday,safe250:d.safe250,rows:d.results_v2.rows.filter(r=>r.src==="collector")},null,1))'
gzip -c collector/dev-out/data.json > collector/dev-out/data.json.gz
rm -f collector/dev-out/data.json
node collector/probe/grade-check.mjs || true
