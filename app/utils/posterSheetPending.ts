import type { BulkReviewMetadataGrid } from "#shared/types/bulkReviewMetadataGrid";
import type {
  PendingPosterSheet,
  PosterSheetMatchResult,
  PosterSheetTitleMatch,
} from "#shared/types/posterSheetMapping";
import {
  applyTitleMatches,
  titleMatchInput,
} from "#shared/utils/posterSheetTitleMatch";

/**
 * Keeps a confirmed poster sheet until its rows are saved into the metadata
 * grid. The sheet is confirmed on the
 * upload step, but grid rows only exist once posters finish extracting, so
 * the rows wait and are merged in as posters arrive.
 *
 * The sheet is stored on the bulk submission (GET/PUT/DELETE
 * /api/bulk-poster-submissions/:jobId/poster-sheet-pending), so it survives a
 * reload, a cleared cache or another device. The browser keeps a copy in
 * memory and localStorage only so the grid can read it synchronously; call
 * loadPendingPosterSheet before reading after a page load.
 */

const PREFIX = "posters-science:poster-sheet:";
const cache = new Map<string, PendingPosterSheet | null>();
/** Writes per job go out in order, so an older save never lands last. */
const writes = new Map<string, Promise<unknown>>();

function key(jobId: string) {
  return `${PREFIX}${jobId}`;
}

function endpoint(jobId: string) {
  return `/api/bulk-poster-submissions/${jobId}/poster-sheet-pending`;
}

function readLocal(jobId: string): PendingPosterSheet | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key(jobId));

    return raw ? (JSON.parse(raw) as PendingPosterSheet) : null;
  } catch {
    return null;
  }
}

function writeLocal(jobId: string, sheet: PendingPosterSheet | null) {
  try {
    if (sheet) window.localStorage.setItem(key(jobId), JSON.stringify(sheet));
    else window.localStorage.removeItem(key(jobId));
  } catch {
    // Storage blocked or full: the server copy is the one that counts.
  }
}

function setCached(jobId: string, sheet: PendingPosterSheet | null) {
  cache.set(jobId, sheet);
  writeLocal(jobId, sheet);
  window.dispatchEvent(
    new CustomEvent("poster-sheet-updated", { detail: { jobId } }),
  );
}

function enqueue(jobId: string, task: () => Promise<unknown>) {
  const next = (writes.get(jobId) ?? Promise.resolve())
    .catch(() => undefined)
    .then(task)
    .catch((error) => {
      console.error("[poster-sheet] could not save the pending sheet", error);
    });
  writes.set(jobId, next);

  return next;
}

/** The cached pending sheet (synchronous). */
export function readPendingPosterSheet(
  jobId: string | null,
): PendingPosterSheet | null {
  if (!jobId || typeof window === "undefined") return null;
  if (cache.has(jobId)) return cache.get(jobId) ?? null;

  return readLocal(jobId);
}

/**
 * Fetch the pending sheet from the server and refresh the cache. A sheet that
 * exists only in this browser (confirmed before sheets were stored on the
 * batch) is sent up once. Falls back to the cached copy when offline.
 */
export async function loadPendingPosterSheet(
  jobId: string | null,
): Promise<PendingPosterSheet | null> {
  if (!jobId || typeof window === "undefined") return null;
  await writes.get(jobId);
  try {
    const { pending } = await $fetch<{ pending: PendingPosterSheet | null }>(
      endpoint(jobId),
    );
    if (pending) {
      cache.set(jobId, pending);
      writeLocal(jobId, pending);

      return pending;
    }
    const local = readLocal(jobId);
    if (local) {
      await writePendingPosterSheet(jobId, local);

      return local;
    }
    cache.set(jobId, null);

    return null;
  } catch {
    return readPendingPosterSheet(jobId);
  }
}

export function writePendingPosterSheet(
  jobId: string,
  sheet: PendingPosterSheet,
): Promise<unknown> {
  setCached(jobId, sheet);

  return enqueue(jobId, () =>
    $fetch(endpoint(jobId), {
      method: "PUT",
      body: JSON.stringify(sheet),
      headers: { "Content-Type": "application/json" },
    }),
  );
}

export function clearPendingPosterSheet(jobId: string): Promise<unknown> {
  setCached(jobId, null);

  return enqueue(jobId, () => $fetch(endpoint(jobId), { method: "DELETE" }));
}

/**
 * After a grid save: mark the saved posters so the sheet doesn't fill them
 * again (the server records them too). The sheet's rows stay as the source of
 * truth: if a poster's extraction runs again (a retry, or a stopped batch
 * resumed), the server unlocks it and the next grid load puts the sheet
 * values back over the new extraction. The rows also keep their files
 * linked, so title matching never pairs another row with them.
 */
export function forgetSavedPosterSheetRows(
  jobId: string | null,
  _fileNames: string[],
  savedPosterIds: number[] = [],
): Promise<unknown> {
  if (!jobId || !savedPosterIds.length) return Promise.resolve();
  const pending = readPendingPosterSheet(jobId);
  if (!pending) return Promise.resolve();
  const saved = new Set(pending.savedPosterIds ?? []);
  if (savedPosterIds.every((id) => saved.has(id))) return Promise.resolve();
  const next: PendingPosterSheet = {
    ...pending,
    savedPosterIds: [...new Set([...saved, ...savedPosterIds])],
  };

  return writePendingPosterSheet(jobId, next);
}

/**
 * Link sheet rows that have no file name to extracted posters by title (and
 * authors when titles are close). Every match is used, without asking the
 * organizer. Runs whenever the grid loads, so posters that finish
 * extracting later are handled on a later load. Returns the matches applied in
 * this pass.
 */
export async function matchPendingPosterSheetByTitle(
  jobId: string | null,
  grid: BulkReviewMetadataGrid,
): Promise<PosterSheetTitleMatch[]> {
  const pending = readPendingPosterSheet(jobId);
  if (!jobId || !pending) return [];
  const input = titleMatchInput(pending, grid);
  if (!input.rows.length || !input.posters.length) return [];
  // The same rows against the same posters give the same answer: skip the
  // request until a poster finishes extracting or its title or authors change.
  const checked = titleMatchFingerprint(input);
  if (pending.titleMatchChecked === checked) return [];
  try {
    const result = await $fetch<PosterSheetMatchResult>(
      `/api/bulk-poster-submissions/${jobId}/poster-sheet-match`,
      { method: "POST", body: input },
    );
    const matched = applyTitleMatches(pending, result.matches ?? []);
    await writePendingPosterSheet(jobId, {
      ...matched.pending,
      // After new matches the input shrinks, so record what the next load
      // would send: it holds nothing new to match.
      titleMatchChecked: matched.applied.length
        ? titleMatchFingerprint(titleMatchInput(matched.pending, grid))
        : checked,
    });

    return matched.applied;
  } catch {
    // Matching is a helper: the grid still loads, and rows wait for the next try.
    return [];
  }
}

/** Short stable key for a title-match request (FNV-1a over its JSON). */
function titleMatchFingerprint(input: unknown): string {
  const text = JSON.stringify(input);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }

  return `${text.length}:${hash.toString(36)}`;
}
