set -x
# Test of the every-prop grader on today's saved board; nothing here touches main.
rm -rf collector/dev-out; mkdir -p collector/dev-out
cp parlay/data.json collector/dev-out/c.json; cp -r collector/state collector/dev-out/state-c
COLLECTOR_DATA=collector/dev-out/c.json COLLECTOR_STATE=collector/dev-out/state-c COLLECTOR_ARCHIVE=collector/dev-out/archive COLLECTOR_NO_ARCHIVE=1 COLLECTOR_NO_PICKS=1 \
  COLLECTOR_LEDGER_DATE=$(TZ=America/New_York date +%F) node collector/run.mjs 2>&1 | tee collector/dev-out/run-c.log | tail -40
ls -la collector/dev-out/archive/*/
node -e '
const fs=require("fs"),z=require("zlib"),p=require("path");
const dir=fs.readdirSync("collector/dev-out/archive")[0];
const out={};
for (const f of fs.readdirSync("collector/dev-out/archive/"+dir)) {
  const d=JSON.parse(z.gunzipSync(fs.readFileSync(p.join("collector/dev-out/archive",dir,f))));
  const by={}; for (const x of d.lines){const k=x.market+"|"+x.side; by[k]=(by[k]??0)+1;}
  out[f]={snapshots:d.snapshots,lines:d.lines.length,alts:d.lines.filter(x=>x.alt).length,unders:d.lines.filter(x=>x.side==="under").length,graded:d.lines.filter(x=>x.res).length,byMarketSide:by,sampleGraded:d.lines.filter(x=>x.res).slice(0,8),sample:d.lines.slice(0,3)};
}
fs.writeFileSync("collector/dev-out/ledger-check.json",JSON.stringify(out,null,1));'
cp collector/dev-out/state-c/ledger/days.json collector/dev-out/ledger-days.json 2>/dev/null
rm -rf collector/dev-out/c.json collector/dev-out/state-c collector/dev-out/archive
