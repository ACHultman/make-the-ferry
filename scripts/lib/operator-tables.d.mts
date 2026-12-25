export interface Tables {
  samples: { date: unknown; label: string }[];
  blocks: { code: string; start: string; end: string }[];
}
export interface Comparison {
  samples: { code: string; from: string; to: string; label: string; fed: string[]; pub: string[]; extra: string[]; missing: string[] }[];
  periods: { code: string; start: string; end: string; from: string; to: string; days: number; wrong: string[] }[];
  routes: Map<string, { days: number; matched: number }>;
}
export function parseTables(text: string, api: object): Tables;
export function compare(feed: object, tables: Tables, api: object): Comparison;
