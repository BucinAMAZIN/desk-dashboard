set -x
# Test of the injury check, pulled props and NBA defense ranks on copies; nothing here touches main.
rm -rf collector/dev-out; mkdir -p collector/dev-out
# A: today's real posted picks (pulled-prop check, Sleeper list, app status block)
cp parlay/data.json collector/dev-out/a.json; cp -r collector/state collector/dev-out/state-a
COLLECTOR_DATA=collector/dev-out/a.json COLLECTOR_STATE=collector/dev-out/state-a COLLECTOR_NO_ARCHIVE=1 node collector/run.mjs 2>&1 | tee collector/dev-out/run-a.log | tail -60
# B: rebuild today's picks from scratch (injury holds, NBA ranks on every NBA prop)
cp parlay/data.json collector/dev-out/b.json; cp -r collector/state collector/dev-out/state-b; rm -f collector/dev-out/state-b/days/$(TZ=America/New_York date +%F).json
COLLECTOR_DATA=collector/dev-out/b.json COLLECTOR_STATE=collector/dev-out/state-b COLLECTOR_NO_ARCHIVE=1 node collector/run.mjs 2>&1 | tee collector/dev-out/run-b.log | tail -80
node -e '
const fs=require("fs");
for (const k of ["a","b"]) {
  const d=JSON.parse(fs.readFileSync(`collector/dev-out/${k}.json`));
  const plays=[...(d.edge?.picks??[]),...(d.legday?.board??[]),...Object.values(d.today?.sports??{}).flatMap(s=>[s.potd,...(s.parlay?.legs??[])].filter(Boolean)),...Object.values(d.safe250?.sports??{}).flatMap(s=>s.legs??[])];
  fs.writeFileSync(`collector/dev-out/${k}-check.json`,JSON.stringify({player_status_n:d.player_status?.players?.length,player_status_sample:d.player_status?.players?.slice(0,8),late_injury:d.late_injury,
    plays:plays.map(p=>({pick:p.pick??p.player+" "+p.prop,sport:p.sport,why:p.why,hr_absent:p.hr_absent??null,opp_rank:p.ctx?.opp_rank??null})),safe250_notes:d.safe250?.notes},null,1));
}'
du -sh collector/dev-out/state-b/allowed/nba.json collector/dev-out/state-a/injuries/* 2>/dev/null
rm -f collector/dev-out/a.json collector/dev-out/b.json; rm -rf collector/dev-out/state-a/days collector/dev-out/state-b/days collector/dev-out/state-*/ids collector/dev-out/state-*/allowed/n[hf]l.json
