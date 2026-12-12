import { BULK_REVIEW_CONTRIBUTOR_AFFILIATION_SLOT_COUNT } from "#shared/bulkReviewWorkbookManifest";
import type {
  PendingPosterSheet,
  PosterSheetRow,
} from "#shared/types/posterSheetMapping";
import { lookupInBatches } from "~/utils/orcidBatches";
import {
  loadPendingPosterSheet,
  readPendingPosterSheet,
  writePendingPosterSheet,
} from "~/utils/posterSheetPending";

const CREATORS_SHEET = "Creators";
const BATCH_SIZE = 25;

function affiliations(row: PosterSheetRow): string[] {
  const names: string[] = [];
  for (
    let slot = 1;
    slot <= BULK_REVIEW_CONTRIBUTOR_AFFILIATION_SLOT_COUNT;
    slot++
  ) {
    const name = (row[`contributor_affiliation_${slot}_name`] ?? "").trim();
    if (name) names.push(name);
  }

  return names;
}

function personKey(row: PosterSheetRow): string {
  return [row.given_name, row.family_name, ...affiliations(row)]
    .map((part) => (part ?? "").trim().toLowerCase())
    .join("|");
}

/** Extraction's rule: a person with both names, an affiliation and no ORCID iD. */
function needsOrcid(row: PosterSheetRow): boolean {
  return (
    row.name_type !== "Organizational" &&
    !(row.name_identifier ?? "").trim() &&
    !!(row.given_name ?? "").trim() &&
    !!(row.family_name ?? "").trim() &&
    affiliations(row).length > 0
  );
}

/** Store these results and fill every row with an ORCID iD found. */
function saveLookups(jobId: string, results: Record<string, string>) {
  const latest = readPendingPosterSheet(jobId);
  const rows = latest?.sheets[CREATORS_SHEET];
  if (!latest || !rows) return;
  const lookups = { ...latest.orcidLookups, ...results };
  let filled = false;
  const next = rows.map((row) => {
    const orcid = needsOrcid(row) ? lookups[personKey(row)] : "";
    if (!orcid) return row;
    filled = true;

    return { ...row, name_identifier: orcid };
  });
  if (!filled && !Object.keys(results).length) return;
  void writePendingPosterSheet(jobId, {
    ...latest,
    orcidLookups: lookups,
    sheets: { ...latest.sheets, [CREATORS_SHEET]: next },
  });
}

/** Worksheet authors not looked up before, one per person. */
function peopleToLookUp(pending: PendingPosterSheet | null) {
  const looked = pending?.orcidLookups ?? {};
  const people = new Map<string, PosterSheetRow>();
  for (const row of pending?.sheets[CREATORS_SHEET] ?? []) {
    const key = personKey(row);
    if (needsOrcid(row) && !(key in looked)) people.set(key, row);
  }

  return people;
}

/** Authors not looked up yet, from the cached worksheet so it answers at once. */
export function worksheetOrcidsLeft(jobId: string): number {
  return peopleToLookUp(readPendingPosterSheet(jobId)).size;
}

/** Look up the authors left, saving after each batch. */
export async function lookupWorksheetOrcids(
  jobId: string,
  onProgress: (done: number, total: number) => void = () => {},
  keepGoing: () => boolean = () => true,
): Promise<{ found: number; failed: number }> {
  let found = 0;
  let failed = 0;
  try {
    const people = peopleToLookUp(await loadPendingPosterSheet(jobId));
    // Fill people looked up for an earlier worksheet.
    saveLookups(jobId, {});
    if (!people.size) return { found, failed };

    let done = 0;
    onProgress(done, people.size);
    const result = await lookupInBatches(
      [...people.entries()],
      BATCH_SIZE,
      async (batch) => {
        const { orcids } = await $fetch<{ orcids: string[] }>(
          `/api/bulk-poster-submissions/${jobId}/sheet-orcid-lookup`,
          {
            method: "POST",
            body: {
              people: batch.map(([, row]) => ({
                given_name: row.given_name,
                family_name: row.family_name,
                affiliations: affiliations(row),
              })),
            },
          },
        );

        return orcids;
      },
      (batch, orcids) => {
        found += orcids.filter(Boolean).length;
        saveLookups(
          jobId,
          Object.fromEntries(
            batch.map(([key], index) => [key, orcids[index] ?? ""]),
          ),
        );
        done += batch.length;
        onProgress(done, people.size);
      },
      keepGoing,
    );
    failed = result.failed.length;
  } catch {
    // Find ORCID on a cell still works.
  }

  return { found, failed };
}
