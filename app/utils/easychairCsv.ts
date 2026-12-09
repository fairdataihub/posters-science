/** EasyChair's CSV export; only submission.csv is required. */
export const EASYCHAIR_CSV_FILES = [
  "submission.csv",
  "author.csv",
  "submission_topic.csv",
  "topics.csv",
] as const;

export type EasyChairCsvFile = (typeof EASYCHAIR_CSV_FILES)[number];

/** The spellings each export file is known by, after normalizing. */
const ROLE_STEMS: Record<EasyChairCsvFile, string[]> = {
  "submission.csv": ["submission", "submissions"],
  "author.csv": ["author", "authors"],
  "submission_topic.csv": ["submission topic", "submission topics"],
  "topics.csv": ["topic", "topics"],
};

/**
 * Which EasyChair export file a CSV is, from its name, or null when the name
 * is not one of them. Case, spaces versus underscores or hyphens, and the
 * copy marks a browser or the organizer adds are ignored, so
 * "submission (1).csv", "Submission-2.csv", "submissions.csv" and
 * "submission copy.csv" all count as submission.csv. A name we don't know is
 * still sent: the extraction API recognizes the tables by their columns.
 */
export function easychairCsvRole(fileName: string): EasyChairCsvFile | null {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  if (!/\.(csv|tsv)$/i.test(base)) return null;
  const stem = base
    .replace(/\.(csv|tsv)$/i, "")
    .toLowerCase()
    .replace(/[_\-.\s]+/g, " ")
    .trim()
    // Copy marks: "(1)", "[2]", "copy", "copy 2", a trailing number.
    .replace(/(\s*(\(\d+\)|\[\d+\]|copy(\s\d+)?|\d+))+$/, "")
    .trim();

  for (const [file, stems] of Object.entries(ROLE_STEMS)) {
    if (stems.includes(stem)) return file as EasyChairCsvFile;
  }

  return null;
}
