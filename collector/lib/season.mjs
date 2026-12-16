// Seasons: every saved record carries its sport's season, and only this season and last season are kept.
// Jasen's call (Dec 15, 2026): keep this season and the one before; anything older is deleted completely, no summary.
//
// NBA and NHL: "2026-27", October to June, playoffs included (a date from August on starts the next season).
// NFL: "2026", September to February (January and February belong to the season that started the September before).
// MLB, WNBA and anything else: the calendar year, "2027".

const SPLIT = new Set(["nba", "nhl"]);

/** The season a date (YYYY-MM-DD, Eastern) belongs to for one sport. */
export function seasonOf(sport, date) {
  const y = Number(String(date).slice(0, 4));
  const m = Number(String(date).slice(5, 7));
  if (!y || !m) return null;
  if (SPLIT.has(sport)) {
    const start = m >= 8 ? y : y - 1;
    return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
  }
  if (sport === "nfl") return String(m <= 2 ? y - 1 : y);
  return String(y);
}

/** The season before this one, in the same spelling. */
export function seasonBefore(season) {
  const m = /^(\d{4})(?:-(\d{2}))?$/.exec(String(season));
  if (!m) return null;
  const start = Number(m[1]) - 1;
  return m[2] != null ? `${start}-${String((start + 1) % 100).padStart(2, "0")}` : String(start);
}

/** This season and last season for a sport, as of today. */
export function keptSeasons(sport, today) {
  const cur = seasonOf(sport, today);
  return [cur, seasonBefore(cur)];
}

/** True when a date's season is still kept for that sport. */
export function keeps(sport, date, today) {
  return keptSeasons(sport, today).includes(seasonOf(sport, date));
}

/** The first day still kept for a sport (the first day of last season). */
export function keepFrom(sport, today) {
  const last = keptSeasons(sport, today)[1];
  const y = Number(last.slice(0, 4));
  if (SPLIT.has(sport)) return `${y}-08-01`;
  if (sport === "nfl") return `${y}-03-01`;
  return `${y}-01-01`;
}

/** Every sport the collector saves. */
export const SEASON_SPORTS = ["nba", "nhl", "nfl", "mlb", "wnba"];

/** The earliest first-kept day over every sport: nothing before it is kept for anyone. */
export function keepFromAll(today, sports = SEASON_SPORTS) {
  return sports.map((s) => keepFrom(s, today)).sort()[0];
}

/** A file-safe name for a player: "Stephen Curry" -> "stephen-curry". */
export function slugOf(name) {
  return String(name).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "player";
}
