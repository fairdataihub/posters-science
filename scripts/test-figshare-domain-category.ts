/**
 * Checks the Figshare category the forms start from: the closest category to
 * a poster's OpenAlex domain, and the domain most posters of a batch have.
 * Run with: pnpm test:figshare-domain-category
 */
import assert from "node:assert/strict";
import {
  figshareCategoryIdsForDomain,
  majorityDomain,
} from "../server/utils/figshareDomainCategory";

// A slice of figshare.com's category list (ANZSRC 2020 codes).
const categories = [
  { id: 24445, source_id: "3199", is_selectable: false },
  { id: 24454, source_id: "319999", is_selectable: true },
  { id: 24892, source_id: "329999", is_selectable: true },
  { id: 27241, source_id: "429999", is_selectable: true },
  { id: 27772, source_id: "449999", is_selectable: true },
  { id: 30289, source_id: "519999", is_selectable: true },
];

// Each domain maps to its catch-all category, whatever the case or spacing.
assert.deepEqual(
  figshareCategoryIdsForDomain("Life Sciences", categories),
  [24454],
);
assert.deepEqual(
  figshareCategoryIdsForDomain(" health sciences ", categories),
  [24892],
);
assert.deepEqual(
  figshareCategoryIdsForDomain("Physical Sciences", categories),
  [30289],
);
assert.deepEqual(
  figshareCategoryIdsForDomain("SOCIAL SCIENCES", categories),
  [27772],
);

// No suggestion without a known domain, or when the account's list lacks the
// category (an institutional portal with its own list).
assert.deepEqual(figshareCategoryIdsForDomain(null, categories), []);
assert.deepEqual(figshareCategoryIdsForDomain("Other", categories), []);
assert.deepEqual(figshareCategoryIdsForDomain("Neuroscience", categories), []);
assert.deepEqual(
  figshareCategoryIdsForDomain("Life Sciences", [
    { id: 1, source_id: "custom" },
  ]),
  [],
);

// A category that can't be picked is never suggested.
assert.deepEqual(
  figshareCategoryIdsForDomain("Life Sciences", [
    { id: 24454, source_id: "319999", is_selectable: false },
  ]),
  [],
);

// The majority domain ignores missing and unknown ones.
assert.equal(
  majorityDomain([
    "Health Sciences",
    "Life Sciences",
    "health sciences",
    null,
    "Other",
    undefined,
    "Other",
    "Other",
  ]),
  "health sciences",
);

// A tie goes to the domain seen first.
assert.equal(
  majorityDomain([
    "Social Sciences",
    "Life Sciences",
    "Life Sciences",
    "Social Sciences",
  ]),
  "social sciences",
);

// Names that only exist on every object are not domains.
assert.equal(
  majorityDomain(["constructor", "constructor", "Life Sciences"]),
  "life sciences",
);
assert.deepEqual(figshareCategoryIdsForDomain("toString", categories), []);

assert.equal(majorityDomain([]), null);
assert.equal(majorityDomain([null, "Other"]), null);

console.log("figshare domain category: all checks passed");
