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

/** How long a claim on a person holds when its tab never releases it. */
export const ORCID_CLAIM_MS = 5 * 60_000;

/**
 * Claims on people whose lookup is running, kept in storage (localStorage in
 * the browser) so a reload or a second tab on the same import does not send
 * them again. Claims are per import and expire, so a closed tab cannot hold
 * anyone for long.
 */
export function orcidClaims(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null,
  jobId: string,
  now: () => number = Date.now,
) {
  const storageKey = `orcid-lookup-claims:${jobId}`;
  const memory = new Map<string, number>();

  const read = (): Map<string, number> => {
    if (!storage) return memory;
    try {
      const parsed = JSON.parse(storage.getItem(storageKey) ?? "{}") as Record<
        string,
        number
      >;

      return new Map(Object.entries(parsed));
    } catch {
      return new Map();
    }
  };
  const write = (claims: Map<string, number>) => {
    const live = [...claims].filter(([, until]) => until > now());
    if (!storage) {
      memory.clear();
      for (const [key, until] of live) memory.set(key, until);

      return;
    }
    try {
      if (live.length) {
        storage.setItem(storageKey, JSON.stringify(Object.fromEntries(live)));
      } else {
        storage.removeItem(storageKey);
      }
    } catch {
      // Storage full or blocked: claims then only last for this call.
    }
  };

  return {
    /** Claims the keys nobody holds now and returns them. */
    claim(keys: string[]): string[] {
      const claims = read();
      const until = now() + ORCID_CLAIM_MS;
      const taken: string[] = [];
      for (const key of new Set(keys)) {
        if ((claims.get(key) ?? 0) > now()) continue;
        claims.set(key, until);
        taken.push(key);
      }
      write(claims);

      return taken;
    },
    /** Lets other tabs and later loads look these keys up again. */
    release(keys: string[]) {
      const claims = read();
      for (const key of keys) claims.delete(key);
      write(claims);
    },
  };
}
