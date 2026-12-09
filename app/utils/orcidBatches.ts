/**
 * Runs an ORCID lookup over many people in small batches. Each person costs
 * the lookup about a third of a second (ORCID allows 2 requests a second), so
 * a large batch outlasts the request timeout in front of the server. A failed
 * batch does not stop the rest: its people are counted and left for the next
 * try.
 */
export async function lookupInBatches<T>(
  people: T[],
  size: number,
  lookup: (batch: T[]) => Promise<string[]>,
  onResult: (batch: T[], orcids: string[]) => boolean | undefined,
): Promise<{ failed: number; stopped: boolean }> {
  const step = Math.max(1, Math.floor(size));
  let failed = 0;
  for (let start = 0; start < people.length; start += step) {
    const batch = people.slice(start, start + step);
    let orcids: string[];
    try {
      orcids = await lookup(batch);
    } catch {
      failed += batch.length;
      continue;
    }
    // onResult returns false to stop early, for example when the organizer
    // moved to another import.
    if (onResult(batch, orcids) === false) return { failed, stopped: true };
  }

  return { failed, stopped: false };
}
