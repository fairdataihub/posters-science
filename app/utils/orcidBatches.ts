/**
 * Runs an ORCID lookup over many people in small batches. Each person costs
 * the lookup about a third of a second (ORCID allows 2 requests a second), so
 * a large batch outlasts the request timeout in front of the server. A failed
 * batch does not stop the rest: its people are counted and left for the next
 * try. keepGoing is checked before every batch, so a run stops as soon as it
 * is no longer wanted (for example, the organizer moved to another import),
 * whether the last batch worked or not. People never sent come back in unsent.
 */
export async function lookupInBatches<T>(
  people: T[],
  size: number,
  lookup: (batch: T[]) => Promise<string[]>,
  onResult: (batch: T[], orcids: string[]) => void,
  keepGoing: () => boolean = () => true,
): Promise<{ failed: T[]; unsent: T[] }> {
  const step = Math.max(1, Math.floor(size));
  const failed: T[] = [];
  for (let start = 0; start < people.length; start += step) {
    if (!keepGoing()) return { failed, unsent: people.slice(start) };
    const batch = people.slice(start, start + step);
    let orcids: string[];
    try {
      orcids = await lookup(batch);
    } catch {
      failed.push(...batch);
      continue;
    }
    if (!keepGoing()) {
      // The answer came back too late to use: treat the batch as not sent.
      return { failed, unsent: people.slice(start) };
    }
    onResult(batch, orcids);
  }

  return { failed, unsent: [] };
}
