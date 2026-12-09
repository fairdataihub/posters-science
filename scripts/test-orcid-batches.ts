/**
 * Checks lookupInBatches: small batches, a failed batch does not stop the
 * rest, and a stop request ends the run. Run with: pnpm test:orcid-batches
 */
import assert from "node:assert/strict";
import { lookupInBatches } from "../app/utils/orcidBatches";

async function main() {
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
  assert.deepEqual(result, { failed: 0, stopped: false });

  // The second batch fails: the third still runs, and 25 are counted.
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
  assert.equal(done.length, 35);
  assert.deepEqual(result, { failed: 25, stopped: false });

  // Every batch fails.
  result = await lookupInBatches(
    people,
    25,
    async () => {
      throw new Error("down");
    },
    () => {},
  );
  assert.deepEqual(result, { failed: 60, stopped: false });

  // onResult returning false stops the run.
  call = 0;
  result = await lookupInBatches(
    people,
    25,
    async (batch) => {
      call += 1;

      return batch.map(() => "");
    },
    () => false,
  );
  assert.equal(call, 1);
  assert.deepEqual(result, { failed: 0, stopped: true });

  // Nobody to look up, and a size below 1 is treated as 1.
  result = await lookupInBatches(
    [],
    25,
    async () => [],
    () => {},
  );
  assert.deepEqual(result, { failed: 0, stopped: false });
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

  console.log("orcid batch tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
