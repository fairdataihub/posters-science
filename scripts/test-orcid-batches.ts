/**
 * Checks lookupInBatches: small batches, a failed batch does not stop the
 * rest, and a stop request ends the run before the next batch (also after a
 * failure). Run with: pnpm test:orcid-batches
 */
import assert from "node:assert/strict";
import { lookupInBatches } from "../app/utils/orcidBatches";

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

async function main() {
  await testBatches();
  console.log("orcid batch tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
