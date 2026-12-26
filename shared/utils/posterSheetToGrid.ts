import { MORE_AFFILIATIONS_KEY } from "#shared/bulkReviewWorkbookManifest";
import type {
  BulkReviewGridRow,
  BulkReviewMetadataGrid,
} from "#shared/types/bulkReviewMetadataGrid";
import type { PosterSheetRow } from "#shared/types/posterSheetMapping";

/**
 * Merge rows from an organizer's poster sheet into the metadata grid.
 *
 * What the sheet gives is the source of truth: a sheet value replaces the
 * extracted one, with no merging. Extraction only fills fields the sheet does
 * not have, or leaves empty.
 *
 * - One-row-per-poster tabs (About the Poster, Additional information):
 *   filled sheet cells overwrite the matching cells (keywords included). A
 *   track or topic (keywords_added) is added to whatever keywords result.
 * - List tabs (Creators, Related resources, ...): when the sheet gives rows
 *   for a poster, they replace that poster's extracted rows. On Creators, an empty ORCID,
 *   affiliation or ROR on a sheet person is filled from extraction only when
 *   exactly one extracted person matches (Jun Wang and Jie Wang are both
 *   "J Wang", so a sheet "J Wang" gets neither's identifiers).
 * - Posters no sheet row reaches keep their extracted metadata only.
 *
 * Rows link by file name. Posters not in the grid yet (still extracting) are
 * left for a later merge and are not reported as applied.
 */

const CREATORS_SHEET = "Creators";
/** Sheet categories (Curious track, EasyChair topics) added to the keywords. */
const KEYWORDS_ADDED = "keywords_added";
const AFFILIATION_NAME = /^contributor_affiliation_(\d+)_name$/;

export type PosterSheetMergeResult<Row extends BulkReviewGridRow> = {
  rows: Record<string, Row[]>;
  /** File names whose sheet rows are now in the grid */
  appliedFileNames: string[];
  /** Poster ids with at least one changed cell or row */
  changedPosterIds: string[];
};

function fileKey(name: string): string {
  return (name.split(/[\\/]/).pop() ?? name).trim().toLowerCase();
}

function norm(value: string | undefined): string {
  return (value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Given and family name as one string of words. Word breaks are kept, so a
 * different split of the same words matches but run-together names don't
 * ("Ann Marie | Lee" is not "Anna | Rie Lee").
 */
function fullName(row: BulkReviewGridRow): string {
  return norm(`${row.given_name ?? ""} ${row.family_name ?? ""}`);
}

function samePerson(a: BulkReviewGridRow, b: BulkReviewGridRow): boolean {
  // The same name split differently: "Wendy Jansen | Holleboom" and
  // "Wendy | Jansen Holleboom".
  const whole = fullName(a);
  if (whole && whole === fullName(b)) return true;
  const familyA = norm(a.family_name);
  if (!familyA || familyA !== norm(b.family_name)) return false;
  const givenA = norm(a.given_name);
  const givenB = norm(b.given_name);

  return !givenA || !givenB || givenA[0] === givenB[0];
}

/** Keywords cell plus more, in order, each once (case aside). */
function addKeywords(cell: string | undefined, more: string): string {
  const seen = new Set<string>();

  return [...(cell ?? "").split(";"), ...more.split(";")]
    .map((part) => part.trim())
    .filter(
      (part) =>
        part && !seen.has(part.toLowerCase()) && seen.add(part.toLowerCase()),
    )
    .join("; ");
}

/**
 * Keep identifiers extraction found when the sheet names the same person and
 * affiliations. Only when exactly one extracted person matches; two matches
 * (same family name and initial) are left for the organizer.
 */
function carryIdentifiers(
  sheetRow: BulkReviewGridRow,
  extracted: BulkReviewGridRow[],
) {
  let matches = extracted.filter((row) => samePerson(sheetRow, row));
  // Several share the family name and initial: a full given name can still
  // single one out (Jie Wang among Jun and Jie Wang).
  if (matches.length > 1 && norm(sheetRow.given_name).length > 1) {
    matches = matches.filter(
      (row) => norm(row.given_name) === norm(sheetRow.given_name),
    );
  }
  if (matches.length !== 1) return;
  const match = matches[0]!;
  if (!sheetRow.name_identifier && match.name_identifier) {
    sheetRow.name_identifier = match.name_identifier;
  }
  // No affiliation in the sheet for this person: keep the extracted ones.
  const sheetHasAffiliation = Object.entries(sheetRow).some(
    ([key, value]) => AFFILIATION_NAME.test(key) && value,
  );
  if (!sheetHasAffiliation) {
    for (const [key, value] of Object.entries(match)) {
      if (key.startsWith("contributor_affiliation_") && key in sheetRow) {
        sheetRow[key] = value;
      }
    }

    return;
  }
  const rorByName = new Map<string, string>();
  for (const [key, value] of Object.entries(match)) {
    const slot = AFFILIATION_NAME.exec(key)?.[1];
    const ror = slot ? match[`contributor_affiliation_${slot}_ror`] : "";
    if (value && ror) rorByName.set(norm(value), ror);
  }
  for (const [key, value] of Object.entries(sheetRow)) {
    const slot = AFFILIATION_NAME.exec(key)?.[1];
    if (!slot || !value) continue;
    const rorKey = `contributor_affiliation_${slot}_ror`;
    const ror = rorByName.get(norm(value));
    if (ror && !sheetRow[rorKey]) sheetRow[rorKey] = ror;
  }
}

export function mergePosterSheetIntoGrid<Row extends BulkReviewGridRow>(
  grid: Pick<BulkReviewMetadataGrid, "posters" | "sheets">,
  current: Record<string, Row[]>,
  sheetRows: Record<string, PosterSheetRow[]>,
  /** Posters already saved in the grid; their rows are left alone. */
  skipPosterIds: ReadonlySet<string> = new Set(),
): PosterSheetMergeResult<Row> {
  const posterIdByFile = new Map<string, string>();
  const fileNameByPosterId = new Map<string, string>();
  for (const poster of grid.posters) {
    posterIdByFile.set(fileKey(poster.fileName), String(poster.id));
    // When two posters share an id, the first one wins.
    if (!fileNameByPosterId.has(String(poster.id))) {
      fileNameByPosterId.set(String(poster.id), poster.fileName);
    }
  }

  const rows: Record<string, Row[]> = {};
  for (const [name, list] of Object.entries(current)) rows[name] = [...list];

  const applied = new Set<string>();
  const changed = new Set<string>();

  for (const sheet of grid.sheets) {
    const incoming = sheetRows[sheet.name];
    if (!incoming?.length) continue;
    const columns = new Set(sheet.columns.map((column) => column.fillKey));
    const list = rows[sheet.name] ?? [];

    const blankRow = (
      posterId: string,
      fileName: string,
    ): BulkReviewGridRow => {
      const row: BulkReviewGridRow = {};
      for (const key of columns) row[key] = "";
      if (sheet.name === CREATORS_SHEET) row[MORE_AFFILIATIONS_KEY] = "";
      row.poster_id = posterId;
      if (columns.has("file_name")) row.file_name = fileName;

      return row;
    };

    // Group sheet rows by poster.
    const byPoster = new Map<string, PosterSheetRow[]>();
    for (const sheetRow of incoming) {
      const posterId = posterIdByFile.get(fileKey(sheetRow.file_name));
      if (!posterId || skipPosterIds.has(posterId)) continue;
      applied.add(sheetRow.file_name);
      const group = byPoster.get(posterId);
      if (group) group.push(sheetRow);
      else byPoster.set(posterId, [sheetRow]);
    }
    if (!byPoster.size) {
      rows[sheet.name] = list;
      continue;
    }

    if (!sheet.repeatable) {
      // Where each poster's first row sits in the list.
      const firstAt = new Map<string, number>();
      list.forEach((row, index) => {
        if (row.poster_id && !firstAt.has(row.poster_id)) {
          firstAt.set(row.poster_id, index);
        }
      });
      for (const [posterId, posterRows] of byPoster) {
        let at = firstAt.get(posterId);
        if (at === undefined) {
          at = list.length;
          list.push(
            blankRow(posterId, fileNameByPosterId.get(posterId) ?? "") as Row,
          );
          firstAt.set(posterId, at);
          changed.add(posterId);
        }
        const updated = { ...list[at]! } as Row;
        for (const sheetRow of posterRows) {
          for (const [key, value] of Object.entries(sheetRow)) {
            if (key === "file_name" || !columns.has(key) || !value) continue;
            if (updated[key] !== value) {
              (updated as BulkReviewGridRow)[key] = value;
              changed.add(posterId);
            }
          }
          // A track or topic adds to the keywords instead of replacing them.
          if (sheetRow[KEYWORDS_ADDED] && columns.has("keywords")) {
            const next = addKeywords(
              updated.keywords,
              sheetRow[KEYWORDS_ADDED],
            );
            if (updated.keywords !== next) {
              (updated as BulkReviewGridRow).keywords = next;
              changed.add(posterId);
            }
          }
        }
        list[at] = updated;
      }
      rows[sheet.name] = list;
      continue;
    }

    // The sheet's list replaces the extracted list for each poster it reaches.
    // A poster's new rows take the place of its first extracted row;
    // posters with no extracted rows go at the end.
    const extractedByPoster = new Map<string, Row[]>();
    for (const row of list) {
      if (!row.poster_id || !byPoster.has(row.poster_id)) continue;
      const group = extractedByPoster.get(row.poster_id);
      if (group) group.push(row);
      else extractedByPoster.set(row.poster_id, [row]);
    }

    const replacementFor = (posterId: string): Row[] => {
      const fileName = fileNameByPosterId.get(posterId) ?? "";
      const extracted = extractedByPoster.get(posterId) ?? [];
      changed.add(posterId);

      return byPoster.get(posterId)!.map((sheetRow) => {
        const row = blankRow(posterId, fileName);
        for (const [key, value] of Object.entries(sheetRow)) {
          if (key !== "file_name" && columns.has(key) && value)
            row[key] = value;
        }
        if (sheet.name === CREATORS_SHEET) {
          // A lone name is a family name (Zenodo needs one for a person).
          if (!row.family_name && row.given_name) {
            row.family_name = row.given_name;
            row.given_name = "";
          }
          carryIdentifiers(row, extracted);
        }

        return row as Row;
      });
    };

    const next: Row[] = [];
    const placed = new Set<string>();
    for (const row of list) {
      const posterId = row.poster_id;
      if (!posterId || !byPoster.has(posterId)) {
        next.push(row);
        continue;
      }
      if (placed.has(posterId)) continue;
      placed.add(posterId);
      for (const replacement of replacementFor(posterId))
        next.push(replacement);
    }
    for (const posterId of byPoster.keys()) {
      if (placed.has(posterId)) continue;
      for (const replacement of replacementFor(posterId))
        next.push(replacement);
    }

    rows[sheet.name] = next;
  }

  return {
    rows,
    appliedFileNames: [...applied],
    changedPosterIds: [...changed],
  };
}
