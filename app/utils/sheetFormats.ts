export type SheetPlatform = "easychair" | "curious";

export const SHEET_ACCEPT = ".xlsx,.xlsm,.xls,.csv,.tsv";

export function isPosterWorksheet(name: string): boolean {
  return /\.(xlsx|xlsm|xls|csv|tsv)$/i.test(name);
}

type WorksheetFile = {
  name: string;
  required: boolean;
  columns: string[];
};

type WorksheetFormat = {
  label: string;
  description: string;
  columns: string[];
  fileOptions: {
    label: string;
    kind: "excel" | "csv";
    files: WorksheetFile[];
  }[];
  fileRule?: string;
  fills: string;
  links: string;
  note: string;
};

// Shared platform requirements keep file detection and upload guidance consistent.
// TODO: Load these formats and columns from the extraction API's formats endpoint.
const EASYCHAIR_COLUMNS = [
  "#",
  "Title",
  "Authors",
  "Submitted",
  "Last updated",
  "Keywords",
  "Decision",
  "Abstract",
];
const CURIOUS_COLUMNS = [
  "Position",
  "Track",
  "Title",
  "Authors",
  "Contact Author",
  "Contact E-Mail",
  "Affiliation",
  "Abstract",
  "Website",
  "LinkedIn",
  "Instagram",
  "Bluesky",
  "X",
  "Comment",
];

export const PLATFORM_EXPECTATIONS: Record<SheetPlatform, WorksheetFormat> = {
  easychair: {
    label: "EasyChair",
    description: "Export from your EasyChair conference",
    columns: EASYCHAIR_COLUMNS,
    fileOptions: [
      {
        label: "The Excel workbook",
        kind: "excel",
        files: [
          {
            name: "EasyChair_conference_data.xlsx",
            required: true,
            columns: EASYCHAIR_COLUMNS,
          },
        ],
      },
      {
        label: "Or the CSV files",
        kind: "csv",
        files: [
          {
            name: "submission.csv",
            required: true,
            columns: EASYCHAIR_COLUMNS,
          },
          {
            name: "author.csv",
            required: false,
            columns: ["submission #", "first name", "last name", "affiliation"],
          },
          {
            name: "submission_topic.csv",
            required: false,
            columns: ["submission #", "topic"],
          },
          {
            name: "topics.csv",
            required: false,
            columns: ["topic", "header?"],
          },
        ],
      },
    ],
    fills:
      "Title, authors, abstract, keywords and track. author.csv adds each author's details.",
    links:
      "The submission number at the start of each poster file name, such as 17.pdf or 17_smith.pdf. Rows left over are matched by title after extraction.",
    note: "Deleted and not accepted submissions are skipped.",
  },
  curious: {
    label: "Curious",
    description: "The poster information template",
    columns: CURIOUS_COLUMNS,
    fileOptions: [
      {
        label: "The Excel template",
        kind: "excel",
        files: [
          {
            name: "Curious_poster_information.xlsx",
            required: true,
            columns: CURIOUS_COLUMNS,
          },
        ],
      },
    ],
    fileRule: "One file only. CSV files are not accepted.",
    fills: "Title, authors, affiliations, abstract, track and poster number.",
    links:
      "A column with each poster's file name, if you add one. Rows left over are matched by title after extraction.",
    note: "Contact emails and social links are read but not saved.",
  },
};

export const EASYCHAIR_CSV_FILES =
  PLATFORM_EXPECTATIONS.easychair.fileOptions.find(
    (option) => option.kind === "csv",
  )!.files;

export function worksheetPlatform(
  id: string | null | undefined,
): SheetPlatform | null {
  if (id === "easychair") return "easychair";
  if (id === "curious-2027" || id === "curious") return "curious";

  return null;
}
