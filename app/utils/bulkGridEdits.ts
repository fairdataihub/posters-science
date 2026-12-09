/**
 * Keeping unsaved Review Posters grid edits across a reload. The grid holds
 * rows per tab; each row has a poster_id and a client-only _key.
 */

type Row = Record<string, string>;
type KeyedRow = Row & { _key: string };

/** One poster's edits: per tab, its rows now and as they were at the baseline. */
export type PosterEdits<R extends KeyedRow = KeyedRow> = Record<
  string,
  { now: R[]; before: Row[] }
>;

function stripKey({ _key, ...rest }: KeyedRow): Row {
  return rest;
}

function posterOf(row: Row): string {
  return String(row.poster_id ?? "");
}

/** Each poster's rows on every tab, serialized (the grid's poster snapshots). */
export function gridPosterSnapshots(
  rowsByTab: Record<string, KeyedRow[]>,
): Map<string, string> {
  const byPoster = new Map<string, Record<string, Row[]>>();
  for (const [name, rows] of Object.entries(rowsByTab)) {
    for (const row of rows) {
      const id = posterOf(row);
      const tabs = byPoster.get(id) ?? {};
      (tabs[name] ??= []).push(stripKey(row));
      byPoster.set(id, tabs);
    }
  }

  return new Map([...byPoster].map(([id, tabs]) => [id, JSON.stringify(tabs)]));
}

/**
 * The tabs of each poster edited since `baseline` (poster snapshots from the
 * last load, or from when a save was sent).
 */
export function editsSince<R extends KeyedRow>(
  rowsByTab: Record<string, R[]>,
  baseline: Map<string, string>,
): Map<string, PosterEdits<R>> {
  const edits = new Map<string, PosterEdits<R>>();
  const current = gridPosterSnapshots(rowsByTab);
  for (const id of new Set([...current.keys(), ...baseline.keys()])) {
    if (current.get(id) === baseline.get(id)) continue;
    const before = JSON.parse(baseline.get(id) ?? "{}") as Record<
      string,
      Row[]
    >;
    const tabs: PosterEdits<R> = {};
    for (const [name, rows] of Object.entries(rowsByTab)) {
      const now = rows.filter((row) => posterOf(row) === id);
      const was = before[name] ?? [];
      if (JSON.stringify(now.map(stripKey)) === JSON.stringify(was)) continue;
      tabs[name] = { now, before: was };
    }
    edits.set(id, tabs);
  }

  return edits;
}

/**
 * Put edits back on top of the rows just loaded. When a tab's rows were only
 * edited in place, just the changed cells are copied, so cells changed on the
 * server meanwhile (extraction, another tab's save) stay. When rows were added
 * or removed, the edited rows replace the poster's loaded rows, placed by
 * `rank` (the tab's poster order) even if the poster had no rows there.
 */
export function keepEdits<R extends KeyedRow>(
  loadedByTab: Record<string, R[]>,
  edits: Map<string, PosterEdits<R>>,
  rank: (tab: string, posterId: string) => number,
) {
  for (const [id, tabs] of edits) {
    for (const [name, { now, before }] of Object.entries(tabs)) {
      const loaded = loadedByTab[name];
      if (!loaded) continue;
      const mine = loaded.filter((row) => posterOf(row) === id);
      if (now.length === before.length && mine.length === before.length) {
        mine.forEach((row, i) => {
          for (const [key, value] of Object.entries(now[i]!)) {
            if (key !== "_key" && value !== before[i]![key]) {
              (row as Row)[key] = value;
            }
          }
        });
        continue;
      }
      const others = loaded.filter((row) => posterOf(row) !== id);
      const place = rank(name, id);
      let at = others.findIndex((row) => rank(name, posterOf(row)) > place);
      if (at < 0) at = others.length;
      others.splice(at, 0, ...now);
      loadedByTab[name] = others;
    }
  }
}
