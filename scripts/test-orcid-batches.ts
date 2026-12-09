/**
 * Checks lookupInBatches and orcidClaims: small batches, a failed batch does
 * not stop the rest, a stop request ends the run before the next batch (also
 * after a failure), and claims keep a reload or second tab from sending the
 * same people. Run with: pnpm test:orcid-batches
 */
import assert from "node:assert/strict";
import {
  lookupInBatches,
  ORCID_CLAIM_MS,
  orcidClaims,
} from "../app/utils/orcidBatches";

function memoryStorage() {
  const data = new Map<string, string>();

  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
  };
}

async function testBatches() {
  const people = Array.from({ length: 60 }, (_, i) => `p${i}`);

  // Batches of 25: 25, 25, 10, in order.
  const sizes: number[] = [];
  const seen: string[] = [];
  let result = await lookupInBatches(
    people,
    25,
    async (batch) => {
      sizes.push(batch.length);

      return batch.map((p) => `orcid-${p}`);
    },
    (batch, orcids) => {
      batch.forEach((p, i) => {
        assert.equal(orcids[i], `orcid-${p}`);
        seen.push(p);
      });
    },
  );
  assert.deepEqual(sizes, [25, 25, 10]);
  assert.deepEqual(seen, people);
  assert.deepEqual(result, { failed: [], unsent: [] });

  // The second batch fails: the third still runs. Exactly the first and third
  // batches reach onResult, in order, and the second comes back as failed.
  let call = 0;
  const done: string[] = [];
  result = await lookupInBatches(
    people,
    25,
    async (batch) => {
      call += 1;
      if (call === 2) throw new Error("504");

      return batch.map(() => "");
    },
    (batch) => {
      done.push(...batch);
    },
  );
  assert.equal(call, 3);
  assert.deepEqual(done, [...people.slice(0, 25), ...people.slice(50)]);
  assert.deepEqual(result, { failed: people.slice(25, 50), unsent: [] });

  // Every batch fails.
  result = await lookupInBatches(
    people,
    25,
    async () => {
      throw new Error("down");
    },
    () => {},
  );
  assert.deepEqual(result, { failed: people, unsent: [] });

  // The organizer moves away during the first batch: its answer is not used
  // and nothing more is sent.
  call = 0;
  let wanted = true;
  const used: string[] = [];
  result = await lookupInBatches(
    people,
    25,
    async (batch) => {
      call += 1;
      wanted = false;

      return batch.map(() => "x");
    },
    (batch) => {
      used.push(...batch);
    },
    () => wanted,
  );
  assert.equal(call, 1);
  assert.deepEqual(used, []);
  assert.deepEqual(result, { failed: [], unsent: people });

  // The same, but the in-flight batch fails: the run still stops there.
  call = 0;
  wanted = true;
  result = await lookupInBatches(
    people,
    25,
    async () => {
      call += 1;
      wanted = false;
      throw new Error("504");
    },
    () => {},
    () => wanted,
  );
  assert.equal(call, 1);
  assert.deepEqual(result, {
    failed: people.slice(0, 25),
    unsent: people.slice(25),
  });

  // Nobody to look up, and a size below 1 is treated as 1.
  result = await lookupInBatches(
    [],
    25,
    async () => [],
    () => {},
  );
  assert.deepEqual(result, { failed: [], unsent: [] });
  const ones: number[] = [];
  await lookupInBatches(
    ["a", "b"],
    0,
    async (batch) => {
      ones.push(batch.length);

      return [""];
    },
    () => {},
  );
  assert.deepEqual(ones, [1, 1]);
}

function testClaims() {
  const storage = memoryStorage();
  let clock = 1_000;
  const now = () => clock;

  // A second page on the same import (a reload or another tab) skips people
  // the first is looking up, and takes them once they are released.
  const first = orcidClaims(storage, "job1", now);
  const second = orcidClaims(storage, "job1", now);
  assert.deepEqual(first.claim(["a", "b", "a"]), ["a", "b"]);
  assert.deepEqual(second.claim(["a", "b", "c"]), ["c"]);
  first.release(["a"]);
  assert.deepEqual(second.claim(["a", "b"]), ["a"]);

  // Claims are per import.
  assert.deepEqual(orcidClaims(storage, "job2", now).claim(["b"]), ["b"]);

  // A claim from a tab that closed without releasing expires.
  clock += ORCID_CLAIM_MS + 1;
  assert.deepEqual(second.claim(["b"]), ["b"]);

  // Releasing everything clears the stored entry.
  second.release(["a", "b", "c"]);
  assert.equal(storage.data.has("orcid-lookup-claims:job1"), false);

  // Bad stored data is ignored, and no storage still works in memory.
  storage.setItem("orcid-lookup-claims:job3", "not json");
  assert.deepEqual(orcidClaims(storage, "job3", now).claim(["a"]), ["a"]);
  const local = orcidClaims(null, "job1", now);
  assert.deepEqual(local.claim(["a"]), ["a"]);
  assert.deepEqual(local.claim(["a"]), []);
  local.release(["a"]);
  assert.deepEqual(local.claim(["a"]), ["a"]);
}

async function main() {
  await testBatches();
  testClaims();
  console.log("orcid batch tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
