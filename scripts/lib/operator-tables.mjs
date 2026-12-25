// BC Ferries' own tables, transcribed by a person, compared with a feed.
// The format of the tables file is described at the top of
// docs/accuracy/operator-tables-2026-12-24.txt.
//
// `api` is this project's own schedule code: { findSailings, addDays,
// compactDate, formatClock, formatDate, parseDate, wallTimeToInstant,
// weekdayIndex }. The script passes the built copy and the tests pass the
// source, so both measure what the server and the web app would say.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

export function parseTables(text, api) {
  const samples = [];
  const blocks = [];
  let block;
  let direction;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line.startsWith("%")) {
      const [date, label] = line.slice(1).trim().split("=");
      samples.push({ date: api.parseDate(date), label });
    } else if (line.startsWith("@")) {
      const [, code, period, flag] = line.split(/\s+/);
      const [start, end] = period.split("-");
      block = { code, start, end, everyDay: flag === "every-day", directions: [] };
      blocks.push(block);
    } else if (line.startsWith(">")) {
      const [from, to] = line.slice(1).split("|").map((s) => s.trim());
      direction = { from, to, days: new Map() };
      block.directions.push(direction);
    } else {
      const [day, ...times] = line.split(/\s+/);
      if (!DAYS.includes(day) || !direction) throw new Error(`Cannot read this line of the tables file: ${line}`);
      direction.days.set(day, times);
    }
  }
  return { samples, blocks };
}

/** "04Jan" inside a block's period. The period can cross New Year. */
function noteDate(token, block) {
  const day = token.slice(0, 2);
  const month = String(MONTHS.indexOf(token.slice(2, 5)) + 1).padStart(2, "0");
  for (const year of [block.start.slice(0, 4), block.end.slice(0, 4)]) {
    const key = `${year}${month}${day}`;
    if (key >= block.start && key <= block.end) return key;
  }
  return `${block.start.slice(0, 4)}${month}${day}`;
}

/** The operator's passenger departures for one date, or undefined when the table does not cover it. */
export function published(block, direction, date, api) {
  const key = api.compactDate(date);
  if (key < block.start || key > block.end) return undefined;
  const row = direction.days.get(DAYS[api.weekdayIndex(date)]) ?? (block.everyDay ? [] : undefined);
  if (!row) return undefined;
  const out = [];
  for (const token of row) {
    const time = token.slice(0, 4);
    const rest = token.slice(4);
    if (rest.startsWith("!")) continue;
    const dates = rest.slice(1).split(",").filter(Boolean).map((t) => noteDate(t, block));
    if (rest.startsWith("+") && !dates.includes(key)) continue;
    if (rest.startsWith("-") && dates.includes(key)) continue;
    out.push(`${time.slice(0, 2)}:${time.slice(2)}`);
  }
  return out.sort();
}

/** What this project says sails between two terminals on one date. */
export function inFeed(feed, direction, date, api) {
  const from = feed.terminals.get(direction.from);
  const to = feed.terminals.get(direction.to);
  if (!from || !to) return [];
  const start = api.wallTimeToInstant(date, 0, 0);
  const end = api.wallTimeToInstant(api.addDays(date, 1), 0, 0);
  return api
    .findSailings(feed, { from, to, notBefore: start, limit: 200, horizonDays: 1 })
    .filter((s) => s.departure < end)
    .map((s) => api.formatClock(s.departure))
    .sort();
}

export function difference(fed, pub) {
  return { extra: fed.filter((t) => !pub.includes(t)), missing: pub.filter((t) => !fed.includes(t)) };
}

/**
 * Every comparison the tables allow: the sample dates, and every day of
 * every table from the first sample date to the end of the feed.
 */
export function compare(feed, tables, api) {
  const samples = [];
  const periods = [];
  const routes = new Map();
  const first = tables.samples.map((s) => api.compactDate(s.date)).sort()[0] ?? "";
  for (const block of tables.blocks) {
    for (const direction of block.directions) {
      for (const sample of tables.samples) {
        const pub = published(block, direction, sample.date, api);
        if (!pub) continue;
        const fed = inFeed(feed, direction, sample.date, api);
        samples.push({ code: block.code, from: direction.from, to: direction.to, date: sample.date, label: sample.label, fed, pub, ...difference(fed, pub) });
      }
      let days = 0;
      const wrong = [];
      for (let date = api.parseDate(block.start); api.compactDate(date) <= block.end; date = api.addDays(date, 1)) {
        const key = api.compactDate(date);
        if (key < first || (feed.info.validTo && key > feed.info.validTo)) continue;
        const pub = published(block, direction, date, api);
        if (!pub) continue;
        days++;
        const d = difference(inFeed(feed, direction, date, api), pub);
        if (d.extra.length || d.missing.length) wrong.push(api.formatDate(date));
      }
      periods.push({ code: block.code, start: block.start, end: block.end, from: direction.from, to: direction.to, days, wrong });
      const total = routes.get(block.code) ?? { days: 0, matched: 0 };
      total.days += days;
      total.matched += days - wrong.length;
      routes.set(block.code, total);
    }
  }
  return { samples, periods, routes };
}
