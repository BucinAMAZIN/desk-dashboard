// "What changed": his last 10 games on one stat against the up to 20 before them, and whether the change came from
// more time on the floor or ice, or from doing more with the time he had. Plain words, display only.
const r1 = (x) => Math.round(x * 10) / 10;
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const mmss = (m) => { const s = Math.round(m * 60); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/**
 * games: newest first, each { v: stat or null (didn't play), t: minutes or null, box: box score or null }.
 * Returns null when there aren't 5 games on each side.
 */
export function trendOf(sport, label, games) {
  const played = games.filter((g) => g && typeof g.v === "number");
  const rec = played.slice(0, 10), bef = played.slice(10, 30);
  if (rec.length < 5 || bef.length < 5) return null;
  const sR = mean(rec.map((g) => g.v)), sB = mean(bef.map((g) => g.v));
  const times = (xs) => xs.map((g) => g.t).filter((t) => typeof t === "number" && t > 0);
  const hasTime = sport === "nba" || sport === "nhl";
  const tR = hasTime ? mean(times(rec)) : null, tB = hasTime ? mean(times(bef)) : null;
  const per = sport === "nhl" ? 20 : 36;
  const unitT = sport === "nhl" ? "ice time" : "minutes";
  const fT = (m) => (sport === "nhl" ? mmss(m) : String(r1(m)));
  const rate = (s, t) => (t ? (s / t) * per : null);
  const rR = tR && tB ? rate(sR, tR) : null, rB = tR && tB ? rate(sB, tB) : null;
  const pct = (a, b) => (b > 0 ? (a - b) / b : a > 0 ? 1 : 0);
  const sP = pct(sR, sB);
  const moved = Math.abs(sR - sB) >= 0.3 && Math.abs(sP) >= 0.12;
  const dir = sR > sB ? "up" : "down";
  const lab = label.toLowerCase();
  const head = `${label} ${moved ? dir : "steady"}: ${r1(sR)} a game in his last ${rec.length}, ${moved ? "was" : "against"} ${r1(sB)} in the ${bef.length} before`;
  const parts = [];
  if (tR != null && tB != null) {
    const tP = pct(tR, tB);
    const rP = pct(rR, rB);
    const tMove = Math.abs(tP) >= 0.08, rMove = Math.abs(rP) >= 0.1;
    const tText = `${fT(tB)} to ${fT(tR)}`;
    const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);
    const rText = `${r1(rB)} to ${r1(rR)} ${lab} per ${per} min`;
    if (!moved) parts.push(`${cap(unitT)} ${fT(tB)} then ${fT(tR)}`);
    else if (tMove && !rMove && Math.sign(tP) === Math.sign(sP)) parts.push(`mostly ${tP > 0 ? "more" : "less"} ${unitT} (${tText}); his rate per minute held about the same`);
    else if (!tMove && rMove) parts.push(`not ${unitT}, which held about the same (${fT(tB)} to ${fT(tR)}); he's ${rP > 0 ? "doing more" : "doing less"} with it (${rText})`);
    else if (tMove && rMove && Math.sign(tP) === Math.sign(rP)) parts.push(`both ${tP > 0 ? "more" : "less"} ${unitT} (${tText}) and ${rP > 0 ? "more" : "less"} per minute (${rText})`);
    else parts.push(`${unitT} ${tText}, ${rText}`);
  }
  // Role hints from the box score.
  const boxMean = (xs, k) => mean(xs.map((g) => g.box?.[k]).filter((x) => typeof x === "number"));
  if (sport === "nhl") {
    const pR = boxMean(rec, "ppp"), pB = boxMean(bef, "ppp");
    if (pR != null && pB != null && Math.abs(pR - pB) >= 0.1) parts.push(`power-play points ${r1(pB)} to ${r1(pR)} a game`);
    const hR = boxMean(rec, "sh"), hB = boxMean(bef, "sh");
    if (hR != null && hB != null && Math.abs(hR - hB) >= 2) parts.push(`shifts ${r1(hB)} to ${r1(hR)} a game`);
  } else if (sport === "nba") {
    const fR = boxMean(rec, "fga"), fB = boxMean(bef, "fga");
    if (fR != null && fB != null && Math.abs(fR - fB) >= 2) parts.push(`shots taken ${r1(fB)} to ${r1(fR)} a game`);
    const aR = boxMean(rec, "tpa"), aB = boxMean(bef, "tpa");
    if (/three/i.test(label) && aR != null && aB != null && Math.abs(aR - aB) >= 1) parts.push(`threes tried ${r1(aB)} to ${r1(aR)} a game`);
  }
  return { moved, dir, sR: r1(sR), sB: r1(sB), nR: rec.length, nB: bef.length, tR, tB, rR, rB, text: `${head}${parts.length ? `. ${moved ? "Why: " : ""}${parts.join("; ")}` : ""}.` };
}
