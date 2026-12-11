/**
 * Checks for app/utils/easychairCsv.ts: which EasyChair export file a CSV is,
 * and keeping one copy of each file. Run: pnpm test:easychair-csv
 */
import { easychairCsvRole, latestOfEachFile } from "../app/utils/easychairCsv";

let failed = 0;
function expect(label: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  failed += 1;
  console.error(
    `FAIL ${label}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`,
  );
}

const roles: [string, string | null][] = [
  ["submission.csv", "submission.csv"],
  ["Submission (1).csv", "submission.csv"],
  ["submission-2.csv", "submission.csv"],
  ["submissions.csv", "submission.csv"],
  ["submission copy.csv", "submission.csv"],
  ["author (3).csv", "author.csv"],
  ["Authors.CSV", "author.csv"],
  ["submission_topic (1).csv", "submission_topic.csv"],
  ["submission-topic.csv", "submission_topic.csv"],
  ["topic.csv", "topics.csv"],
  ["bosc_submission.csv", null],
  ["submission.xlsx", null],
  ["review.csv", null],
];
for (const [name, want] of roles)
  expect(`role of ${name}`, easychairCsvRole(name), want);

const latest = (names: string[]) =>
  latestOfEachFile(names.map((name, i) => ({ name, i }))).map(
    (f) => `${f.name}#${f.i}`,
  );
expect(
  "newer download replaces the older",
  latest(["submission.csv", "author.csv", "submission (1).csv"]),
  ["author.csv#1", "submission (1).csv#2"],
);
expect(
  "same name in another case",
  latest(["Submission.csv", "submission.csv"]),
  ["submission.csv#1"],
);
expect(
  "unknown names by name",
  latest(["export.csv", "EXPORT.csv", "author.csv"]),
  ["EXPORT.csv#1", "author.csv#2"],
);
expect("different files kept", latest(["a.csv", "b.csv"]), [
  "a.csv#0",
  "b.csv#1",
]);
expect("plural is the same file", latest(["author.csv", "authors.csv"]), [
  "authors.csv#1",
]);

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("All EasyChair CSV checks passed.");
