<script setup lang="ts">
import type {
  PosterSheetColumnMapping,
  PosterSheetIssue,
  PosterSheetMappingResult,
  PosterSheetSkipped,
  PosterSheetSkippedRow,
} from "#shared/types/posterSheetMapping";
import type {
  WorksheetHoldReason,
  WorksheetHoldStatus,
} from "#shared/types/bulkWorksheetHold";
import {
  CONFERENCE_WORKSHEET_ACCEPT,
  MAX_CONFERENCE_WORKSHEET_FILES,
  conferenceWorksheetRejection,
} from "#shared/utils/conferenceWorksheets";
import {
  clearPendingPosterSheet,
  loadPendingPosterSheet,
  readPendingPosterSheet,
  writePendingPosterSheet,
} from "~/utils/posterSheetPending";
import WorksheetContactEmail from "~/components/conferences/WorksheetContactEmail.vue";
import SubmissionHoldNotice from "~/components/conferences/SubmissionHoldNotice.vue";
import BulkPosterSkippedRows from "~/components/conferences/BulkPosterSkippedRows.vue";

/**
 * Optional second drop zone on the posters step: the organizer's poster
 * information sheet exported from EasyChair or Curious, the only supported
 * platforms (.xlsx, .xls, .csv, .tsv; an EasyChair export split over CSV files
 * can be dropped together). Platform cards set the instructions.
 * The sheet is mapped to our fields by the extraction API from the chosen
 * platform's template, so there are no columns to choose. A sheet that needs
 * a look opens a panel with how rows link to files and any warnings; once
 * confirmed, the rows fill the metadata grid as posters finish extracting.
 *
 * Rows link to files by a file name column, or by a submission number at the
 * start of the file names. Rows left over are matched by title after
 * extraction. Posters no row links to keep what was read from them, and the
 * grid lists them for the organizer. The confirmed sheet is
 * stored on the batch, so it survives a reload or another device.
 *
 * The poster file names sent with the sheet include files still uploading, so
 * a sheet dropped mid-upload links to every file; the server re-links rows to
 * the stored names once the uploads land.
 */

const props = defineProps<{
  bulkJobId: string | null;
  /**
   * Poster files in this batch, stored or still uploading; a change re-checks
   * the sheet.
   */
  posterFileNames: string[];
  /** True while posters are uploading. We hold off re-checking until it's false. */
  postersUploading?: boolean;
}>();

/**
 * Posters dropped together with the worksheet, named before they start
 * uploading so the first check already counts them. Cleared once the
 * uploads finish, when the batch's own list has them.
 */
const incomingPosterNames = ref<string[]>([]);
/** The batch's posters plus any just dropped with the worksheet. */
const posterNames = computed(() => {
  const names = new Map<string, string>();
  for (const name of [...props.posterFileNames, ...incomingPosterNames.value]) {
    if (!names.has(name.toLowerCase())) names.set(name.toLowerCase(), name);
  }

  return [...names.values()];
});
watch(
  () => props.postersUploading,
  (uploading, was) => {
    if (was && !uploading) incomingPosterNames.value = [];
  },
);
/** The posters from the drop won't upload after all (cancelled): stop matching them. */
function forgetIncomingPosters() {
  if (incomingPosterNames.value.length) incomingPosterNames.value = [];
}

const SHEET_ACCEPT = ".xlsx,.xlsm,.xls,.csv,.tsv";

const uploadRef = ref<{ clearFiles: () => void } | null>(null);
/** One sheet, or an export split over files (EasyChair submission.csv + author.csv). */
const sheetFiles = ref<File[]>([]);
const sheetName = computed(() =>
  sheetFiles.value.map((file) => file.name).join(" + "),
);
const result = ref<PosterSheetMappingResult | null>(null);
const loading = ref(false);
/** The file(s) last refused, named in the rejection dialog. */
const rejectedName = ref("");
/** Overrides "Fix this in your file…" when the file itself is fine. */
const rejectionHint = ref<string | null>(null);
/** Why the sheet was refused and where, shown in the rejection dialog. */
const rejectionIssues = ref<PosterSheetIssue[]>([]);
/** A sheet refused because every row was skipped: which rows and why. */
const rejectionSkippedRows = ref<PosterSheetSkippedRow[]>([]);
/** A sheet's Decision and Deleted columns, which skipped rows are named by. */
type SkipColumns = Pick<PosterSheetColumnMapping, "column" | "field">[];
/**
 * A refused sheet comes back without its mapping, but an EasyChair export
 * always uses these names. On a Curious sheet they're columns the organizer
 * added, named as they chose, so their names aren't known.
 */
const EASYCHAIR_SKIP_COLUMNS: SkipColumns = [
  { field: "decision", column: "Decision" },
  { field: "deleted", column: "Deleted" },
];
/** The refused sheet's Decision and Deleted columns, when known. */
const rejectionSkipColumns = ref<SkipColumns>([]);
const rejectionOpen = ref(false);
/** Files left out (of an EasyChair CSV export, or extra workbooks), named in a notice. */
const leftOutNames = ref<string[]>([]);
const leftOutOpen = ref(false);
/** Why they were left out, when it isn't the EasyChair CSV file list. */
const leftOutReason = ref<string | null>(null);
function notifyLeftOut(names: string[], reason: string | null = null) {
  if (!names.length) return;
  leftOutNames.value = names;
  leftOutReason.value = reason;
  leftOutOpen.value = true;
}
/** Long lists show the first few until the organizer asks for the rest. */
const ISSUES_SHOWN = 5;
const showAllIssues = ref(false);
const shownIssues = computed(() =>
  showAllIssues.value
    ? rejectionIssues.value
    : rejectionIssues.value.slice(0, ISSUES_SHOWN),
);
/**
 * The Send it to us form: open from the start for a worksheet we don't know,
 * behind a button for a file that is only missing something.
 */
const sendPanelOpen = ref(false);
/**
 * Send it to us (and the note about it) is offered only for a file that may
 * be a real export we can't read, not for a mistake the organizer can fix.
 */
const sendOffered = ref(false);
/** The files last refused, kept so they can be tried as the other format. */
const rejectedFiles = ref<File[]>([]);
/**
 * The other supported platform the refused sheet looks like (the extraction
 * API's detected_format), offered as a switch in the rejection dialog.
 */
const suggestedPlatform = ref<SheetPlatform | null>(null);
/**
 * The refused file isn't a worksheet we know: no platform matched it, or it
 * has none of the chosen platform's headers. The dialog then skips the
 * missing columns and offers to ask us to support its platform.
 */
const unrecognized = ref(false);
/** The platform named when sending an unrecognized worksheet to us. */
const requestPlatformName = ref("");

/**
 * Conference platform the sheet was exported from. Only EasyChair and Curious
 * are supported. It is sent with the sheet, and the extraction API refuses a
 * sheet without that platform's columns (format_mismatch).
 */
type SheetPlatform = "easychair" | "curious";
const PLATFORM_OPTIONS: { label: string; value: SheetPlatform }[] = [
  { label: "EasyChair", value: "easychair" },
  { label: "Curious", value: "curious" },
];
/** The platform a sheet matched, from the API's template id. */
function templatePlatform(id: string | null | undefined): SheetPlatform | null {
  if (id === "easychair") return "easychair";
  if (id === "curious" || id?.startsWith("curious-")) return "curious";

  return null;
}
/**
 * The cards: a supported platform or another platform. Choosing is optional:
 * with no worksheet the organizer just continues. The drop zone shows once a
 * supported platform is picked.
 */
type SheetChoice = SheetPlatform | "other";
const choice = ref<SheetChoice | undefined>(undefined);
const worksheetExpanded = ref(false);
type ChoiceCard = { label: string; description: string; value: SheetChoice };
/** One optional platform list; continuing needs no Skip selection. */
const CHOICE_OPTIONS: ChoiceCard[] = [
  {
    label: "EasyChair",
    description: "Conference data workbook (.xlsx) or CSV files",
    value: "easychair",
  },
  {
    label: "Curious",
    description: "Poster information spreadsheet (.xlsx)",
    value: "curious",
  },
  {
    label: "Other platform",
    description:
      "Send us your spreadsheets and we'll look into an integration for your platform",
    value: "other",
  },
];
const platform = computed<SheetPlatform>(() =>
  choice.value === "curious" ? "curious" : "easychair",
);

/**
 * What each card needs before Save and continue, as a problem message or
 * null. A card with nothing added passes: no worksheet is fine.
 */
/** A supported platform's sheet, once added, has to finish importing. */
function sheetCheck(): string | null {
  if (confirmedName.value || !sheetFiles.value.length) return null;
  if (loading.value) return "Wait for your worksheet to finish reading.";
  if (csvMode.value && !hasMainCsv.value)
    return "Add submission.csv, or remove the CSV files to continue without a worksheet.";

  return "Remove your worksheet to continue without one, or add a corrected one.";
}

const CHOICE_CHECKS: Record<SheetChoice, () => string | null> = {
  easychair: sheetCheck,
  curious: sheetCheck,
  other: () =>
    otherFiles.value.length
      ? "Send your worksheets to us, or remove them to continue without a worksheet."
      : null,
};
/** Why Save and continue was refused, shown under the cards. */
const stepProblem = ref<string | null>(null);

/** Called by the wizard on Save and continue: a problem message, or null. */
function validate(): string | null {
  // Held: the team has the worksheet, and the batch waits here for it.
  if (heldAt.value) {
    stepProblem.value =
      heldReason.value === "unsupported_platform"
        ? "We have your spreadsheets and will email you within 7 days. You can continue once we've emailed you."
        : "We're looking into issues with your spreadsheet. You can continue once we've emailed you.";

    return stepProblem.value;
  }
  // A sheet already added (also from an earlier visit) counts as a choice.
  if (confirmedName.value) {
    stepProblem.value = null;

    return null;
  }
  // No platform chosen yet: a worksheet that came in with the posters is
  // still being read, and continuing now would leave it behind.
  stepProblem.value = choice.value
    ? CHOICE_CHECKS[choice.value]()
    : sheetCheck();

  return stepProblem.value;
}

/** Worksheet files that came in with the posters, named in a note. */
const routedNames = ref<string[]>([]);
/** Read the next sheet as whichever platform it matches. */
const detectPlatform = ref(false);
/**
 * How the platform was set when the organizer didn't choose it: recognized
 * from the worksheet's headers, or EasyChair because CSV files are its export.
 */
const foundBy = ref<"headers" | "csv" | null>(null);

/**
 * Worksheet files dropped with the posters. With no platform chosen yet, the
 * sheet is read as whichever one it matches; CSV files are EasyChair's.
 * posterFiles: the posters from the same drop, not uploading yet.
 */
function addFromPosters(files: File[], posterFiles: string[] = []) {
  if (!files.length || heldAt.value) return;
  incomingPosterNames.value = posterFiles;
  if (choice.value !== "easychair" && choice.value !== "curious") {
    choice.value = files.every(isCsv) ? "easychair" : undefined;
    detectPlatform.value = !choice.value;
    foundBy.value = choice.value ? "csv" : "headers";
  } else {
    foundBy.value = null;
  }
  onSheetSelected(files, true);
}

defineExpose({ validate, addFromPosters, forgetIncomingPosters });

/**
 * "Send it to us" in the rejection dialog: the refused files go to the team
 * (Bunny + Slack) with why they were refused, and the batch is held on this
 * step (the server refuses to move it on) until an admin releases it. The
 * organizer then adds their worksheet again, under a format we've added
 * since or as a file we've fixed for them.
 */
const sendingToTeam = ref(false);
const sendError = ref<string | null>(null);
/** When the worksheet was sent to the team, while the batch is held. */
const heldAt = ref<string | null>(null);
const heldReason = ref<WorksheetHoldReason | null>(null);
const heldPlatform = ref<string | null>(null);
/** The hold was released while this page was open. */
const holdReleased = ref(false);
/** Why the released hold was set, for the note after release. */
const releasedReason = ref<WorksheetHoldReason | null>(null);

async function loadHold() {
  if (!props.bulkJobId) return;
  try {
    const result = await $fetch<WorksheetHoldStatus>(
      `/api/bulk-poster-submissions/${props.bulkJobId}/platform-request`,
    );
    if (heldAt.value && !result.heldAt) {
      holdReleased.value = true;
      releasedReason.value = heldReason.value;
    }
    heldAt.value = result.heldAt;
    heldReason.value = result.heldReason;
    heldPlatform.value = result.heldPlatform;
  } catch {
    // Not loaded: keep what we have; the server still enforces the hold.
  }
}

/** Expected by: 7 days after it was sent. */
const heldUntil = computed(() => {
  if (!heldAt.value) return "";
  const due = new Date(new Date(heldAt.value).getTime() + 7 * 86_400_000);

  return due.toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
  });
});

// Check now, then every minute while held, so a release shows without a reload.
let holdTimer: ReturnType<typeof setInterval> | null = null;
onMounted(async () => {
  await loadHold();
  holdTimer = setInterval(() => {
    if (heldAt.value) void loadHold();
  }, 60_000);
});
onBeforeUnmount(() => {
  if (holdTimer) clearInterval(holdTimer);
});

/** The email we'll use about sent worksheets; the account email to start. */
const { user: sessionUser } = useUserSession();
const contactEmail = ref(sessionUser.value?.emailAddress ?? "");
/** They read that sending locks the batch (SubmissionHoldNotice). */
const holdAcknowledged = ref(false);
const contactReady = computed(
  () =>
    holdAcknowledged.value &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.value.trim()),
);
/** Send it to us in the rejection dialog: every required field is filled. */
const canSendToTeam = computed(
  () =>
    contactReady.value &&
    (!unrecognized.value || !!requestPlatformName.value.trim()),
);

/** Other platform card. Sends the files the same way as Send it to us. */
const otherPlatformName = ref("");
const otherFiles = ref<File[]>([]);
const otherUploadRef = ref<{ clearFiles: () => void } | null>(null);
const tooManyOtherFiles = computed(
  () => otherFiles.value.length > MAX_CONFERENCE_WORKSHEET_FILES,
);

/**
 * From the rejection dialog: the refused files and why they were refused.
 * An unrecognized worksheet goes as a request to support its platform.
 */
function sendToTeam() {
  if (!canSendToTeam.value) return;

  return sendWorksheets({
    platform: unrecognized.value
      ? requestPlatformName.value.trim()
      : platformLabel.value,
    source: unrecognized.value ? "other_platform" : undefined,
    files: rejectedFiles.value,
    // The team sees the file name even when it was the only one. A wrong
    // platform has no list: the hint is the reason.
    problems: rejectionIssues.value.length
      ? rejectionIssuesForTeam()
      : [rejectionHint.value ?? ""].filter(Boolean),
  });
}

/** "author.csv · Row 1: message" per refusal reason, for the team. */
function rejectionIssuesForTeam() {
  return rejectionIssues.value.map((issue) =>
    [[issue.file, rowLabel(issue)].filter(Boolean).join(" · "), issue.message]
      .filter(Boolean)
      .join(": "),
  );
}

/** From the Other platform card. */
function sendOtherPlatform() {
  if (!otherPlatformName.value.trim() || tooManyOtherFiles.value) return;

  return sendWorksheets({
    platform: otherPlatformName.value.trim(),
    files: otherFiles.value,
    problems: [],
    source: "other_platform",
  });
}

async function sendWorksheets(request: {
  platform: string;
  files: File[];
  problems: string[];
  /** Set by the Other platform card. */
  source?: "other_platform";
}) {
  if (
    !props.bulkJobId ||
    !request.files.length ||
    !contactReady.value ||
    sendingToTeam.value
  )
    return;
  sendingToTeam.value = true;
  sendError.value = null;
  try {
    const form = new FormData();
    form.append("platform", request.platform);
    form.append("problems", JSON.stringify(request.problems));
    if (request.source) form.append("source", request.source);
    form.append("contact_email", contactEmail.value.trim());
    for (const file of request.files) form.append("worksheet", file, file.name);
    const sent = await $fetch<{ heldAt: string }>(
      `/api/bulk-poster-submissions/${props.bulkJobId}/platform-request`,
      { method: "POST", body: form },
    );
    removeSheet();
    choice.value = undefined;
    otherPlatformName.value = "";
    otherFiles.value = [];
    otherUploadRef.value?.clearFiles();
    heldAt.value = sent.heldAt;
    heldReason.value =
      request.source === "other_platform"
        ? "unsupported_platform"
        : "worksheet_error";
    heldPlatform.value = request.platform || null;
  } catch (error) {
    // Our own messages (400, 502) say what to do; anything else is generic.
    const data = (
      error as { data?: { statusCode?: number; statusMessage?: string } }
    )?.data;
    sendError.value =
      (data?.statusCode === 400 ||
        data?.statusCode === 409 ||
        data?.statusCode === 502) &&
      data.statusMessage
        ? data.statusMessage
        : "We couldn't send your spreadsheet. Try again later.";
  } finally {
    sendingToTeam.value = false;
  }
}

/** "an" before EasyChair, "a" before Curious. */
const platformArticle = computed(() =>
  /^[aeiou]/i.test(platformLabel.value) ? "an" : "a",
);
const platformLabel = computed(
  () =>
    PLATFORM_OPTIONS.find((option) => option.value === platform.value)!.label,
);

/**
 * What each platform's sheet should look like, shown above the drop zone.
 * Kept in line with the extraction API's templates (sheet_mapper.TEMPLATES).
 */
/** Headers that do the same thing, and what that is, in plain words. */
type HeaderInfo = { names: string[]; use: string };
type ExpectedFile = {
  name: string;
  required: boolean;
  /** What the file adds, in one line. */
  about: string;
  /** The sheet the headers are on, for a workbook. */
  sheet?: string;
  /** Headers the file must have, in the export's order. */
  headers: HeaderInfo[];
  /** Headers read when they're there. */
  optional?: HeaderInfo[];
};
type FileOption = {
  label: string;
  icon: string;
  /** One Excel file (any name), or CSV files known by name. */
  kind: "excel" | "csv";
  files: ExpectedFile[];
};

const NOT_SAVED = "Read, not saved";
const EASYCHAIR_SUBMISSION_HEADERS: HeaderInfo[] = [
  {
    names: ["#"],
    use: "Submission number. A poster file whose name starts with it, like 17.pdf or 17_smith.pdf, gets this row",
  },
  { names: ["Title"], use: "Poster title" },
  { names: ["Authors"], use: "Author names" },
  { names: ["Submitted", "Last updated"], use: "Not used" },
  { names: ["Keywords"], use: "Keywords, one per line" },
  {
    names: ["Decision"],
    use: "Only accepted submissions are used; the rest are skipped",
  },
  { names: ["Abstract"], use: "Abstract" },
];
const EASYCHAIR_SUBMISSION_OPTIONAL: HeaderInfo[] = [
  { names: ["Track name"], use: "Added to the keywords" },
  {
    names: ["Form fields"],
    use: "Your submission form's answers: DOI and code links become related links, a license is suggested, and talk-only submissions are skipped",
  },
  { names: ["Deleted"], use: "Deleted submissions are skipped" },
  { names: ["Track #", "Notified", "Reviews sent"], use: "Not used" },
];
const PLATFORM_EXPECTATIONS: Record<
  SheetPlatform,
  {
    /** Ways to send the sheet; more than one means pick one of them. */
    fileOptions: FileOption[];
    /** A short rule said under the options, if any. */
    fileRule?: string;
  }
> = {
  easychair: {
    fileOptions: [
      {
        label: "The Excel workbook",
        icon: "i-lucide-file-spreadsheet",
        kind: "excel",
        files: [
          {
            name: "EasyChair_conference_data.xlsx",
            required: true,
            about:
              "EasyChair's Conference data download. We read each submission from its Submissions sheet, and author details from its Authors sheet.",
            sheet: "Submissions",
            headers: EASYCHAIR_SUBMISSION_HEADERS,
            optional: EASYCHAIR_SUBMISSION_OPTIONAL,
          },
        ],
      },
      {
        label: "The CSV files",
        icon: "i-lucide-files",
        kind: "csv",
        files: [
          {
            name: "submission.csv",
            required: true,
            about:
              "Your submissions, one row each. It's the only CSV file you need.",
            headers: EASYCHAIR_SUBMISSION_HEADERS,
            optional: EASYCHAIR_SUBMISSION_OPTIONAL,
          },
          {
            name: "author.csv",
            required: false,
            about: "Each author's name, affiliation and ORCID iD.",
            headers: [
              {
                names: ["submission #"],
                use: "The submission the author is on",
              },
              { names: ["first name", "last name"], use: "Author name" },
              { names: ["affiliation"], use: "Author affiliation" },
            ],
            optional: [
              {
                names: ["Web page"],
                use: "The author's ORCID iD, when it's an orcid.org link",
              },
              {
                names: ["email", "country", "person #", "corresponding?"],
                use: NOT_SAVED,
              },
            ],
          },
          {
            name: "submission_topic.csv",
            required: false,
            about:
              "The topics picked for each submission, added to its keywords.",
            headers: [
              {
                names: ["submission #"],
                use: "The submission the topic is on",
              },
              { names: ["topic"], use: "Added to the keywords" },
            ],
          },
          {
            name: "topics.csv",
            required: false,
            about: "Your conference's topic list, to leave out group headings.",
            headers: [
              { names: ["topic"], use: "Topic name" },
              {
                names: ["header?"],
                use: "Marks group headings, which aren't used as keywords",
              },
            ],
          },
        ],
      },
    ],
  },
  curious: {
    fileOptions: [
      {
        label: "The Excel template",
        icon: "i-lucide-file-spreadsheet",
        kind: "excel",
        files: [
          {
            name: "Curious_poster_information.xlsx",
            required: true,
            about: "Curious's poster information template, one row per poster.",
            headers: [
              {
                names: ["Position"],
                use: "Poster number. A poster file whose name starts with it can get this row",
              },
              { names: ["Track"], use: "Added to the keywords" },
              { names: ["Title"], use: "Poster title" },
              { names: ["Authors"], use: "Author names" },
              { names: ["Contact Author", "Contact E-Mail"], use: NOT_SAVED },
              { names: ["Affiliation"], use: "Author affiliations" },
              { names: ["Abstract"], use: "Abstract" },
              { names: ["Website"], use: "Added as a related link" },
              {
                names: ["LinkedIn", "Instagram", "Bluesky", "X", "Comment"],
                use: NOT_SAVED,
              },
            ],
          },
        ],
      },
    ],
    fileRule: "One file only. CSV files are not accepted.",
  },
};
const expectations = computed(() => PLATFORM_EXPECTATIONS[platform.value]);

/** Every header name, in order. */
function headerNames(headers: HeaderInfo[]) {
  return headers.flatMap((header) => header.names);
}

/** Whether a header row has any header the chosen platform's files use. */
function hasPlatformHeaders(found: string[]) {
  const known = new Set(
    expectations.value.fileOptions.flatMap((option) =>
      option.files.flatMap((file) =>
        headerNames([...file.headers, ...(file.optional ?? [])]).map((name) =>
          name.toLowerCase(),
        ),
      ),
    ),
  );

  return found.some((header) => known.has(header.trim().toLowerCase()));
}

/**
 * "author.csv · Row 1", or null when it isn't at one place. The file is left
 * out when it was the only one sent: the dialog title already names it.
 */
function issuePlace(issue: PosterSheetIssue) {
  const file = rejectedFiles.value.length > 1 ? issue.file : null;
  const parts = [
    file,
    issue.sheet ? `${issue.sheet} sheet` : null,
    rowLabel(issue),
  ].filter(Boolean);

  return parts.length ? parts.join(" · ") : null;
}

/**
 * "Header row" for a problem with the column names (the API sends the
 * columns it found or missed), else "Row 4". Null when it isn't at a row.
 */
function rowLabel(issue: PosterSheetIssue) {
  if (!issue.row) return null;

  return issue.found.length || issue.missing.length
    ? "Header row"
    : `Row ${issue.row}`;
}
const confirmedName = ref<string | null>(
  readPendingPosterSheet(props.bulkJobId)?.sheetFileName ?? null,
);
/**
 * The imported sheet's skipped rows and why. Kept with the stored sheet, as
 * its mapping result isn't, so a reload still lists them.
 */
const keptSkipped = ref<PosterSheetSkipped | null>(
  readPendingPosterSheet(props.bulkJobId)?.skipped ?? null,
);

// The stored copy wins over this browser's cache (another device, a reload).
onMounted(async () => {
  const pending = await loadPendingPosterSheet(props.bulkJobId);
  if (!sheetFiles.value.length) {
    confirmedName.value = pending?.sheetFileName ?? null;
    keptSkipped.value = pending?.skipped ?? null;
  }
});

/** What the sheet step looked like before a drop, to go back to if refused. */
type SheetSnapshot = {
  files: File[];
  result: PosterSheetMappingResult | null;
  confirmedName: string | null;
  choice: SheetChoice | undefined;
};

function snapshot(): SheetSnapshot {
  return {
    files: [...sheetFiles.value],
    result: result.value,
    confirmedName: confirmedName.value,
    choice: choice.value,
  };
}

/**
 * Refuse what was just added: put the step back as it was before (so the
 * drop zone and any files already in come back) and explain in the dialog.
 */
function rejectSheet(
  message: string,
  issues: PosterSheetIssue[],
  before: SheetSnapshot,
  name: string,
  {
    hint,
    files,
    switchTo,
    canSend = true,
    skippedRows = [],
    skipColumns = [],
    unknown = false,
  }: {
    hint?: string;
    /** The refused files, kept for Send it to us and the platform switch. */
    files: File[];
    switchTo?: SheetPlatform | null;
    /** Every row was skipped: list them so the organizer can check why. */
    skippedRows?: PosterSheetSkippedRow[];
    /** The columns those rows were skipped by, when their names are known. */
    skipColumns?: SkipColumns;
    /**
     * False when the organizer can fix it themselves (the wrong platform,
     * file types or files) or should just retry: no Send it to us then.
     */
    canSend?: boolean;
    /** Not a worksheet we know (see `unrecognized`). */
    unknown?: boolean;
  },
) {
  sendOffered.value = canSend && !switchTo && files.length > 0;
  unrecognized.value = unknown;
  // The next file is read as the chosen platform, not detected from this drop.
  detectPlatform.value = false;
  requestPlatformName.value = "";
  rejectedName.value = name;
  rejectionHint.value = hint ?? null;
  // A hint that says it all (the wrong platform) needs no list under it.
  rejectionIssues.value = issues.length
    ? issues
    : hint
      ? []
      : [
          {
            message,
            file: null,
            sheet: null,
            row: null,
            missing: [],
            found: [],
          },
        ];
  rejectionSkippedRows.value = skippedRows;
  rejectionSkipColumns.value = skipColumns;
  suggestedPlatform.value = switchTo ?? null;
  rejectedFiles.value = files;
  sendError.value = null;
  sendPanelOpen.value = unknown;
  holdAcknowledged.value = false;
  showAllIssues.value = false;
  sheetFiles.value = before.files;
  result.value = before.result;
  confirmedName.value = before.confirmedName;
  choice.value = before.choice;
  rejectionOpen.value = true;
}

const suggestedLabel = computed(
  () =>
    PLATFORM_OPTIONS.find((o) => o.value === suggestedPlatform.value)?.label ??
    "",
);

const rejectionTitle = computed(() => {
  const many = rejectedFiles.value.length > 1;
  if (unrecognized.value)
    return many
      ? "We don't recognize these files"
      : "We don't recognize this worksheet";

  if (suggestedLabel.value && !many)
    return `This looks like ${/^[aeiou]/i.test(suggestedLabel.value) ? "an" : "a"} ${suggestedLabel.value} worksheet`;

  return many
    ? "We couldn't use these files"
    : `We couldn't use ${rejectedName.value || "this file"}`;
});
const rejectionDescription = computed(() => {
  if (unrecognized.value) {
    const name = rejectedName.value || "This file";
    const known =
      choice.value === "easychair" || choice.value === "curious"
        ? `doesn't have the headers ${platformArticle.value} ${platformLabel.value} export has`
        : "doesn't look like an EasyChair or Curious export";

    return `${name} ${known}.`;
  }

  return (
    rejectionHint.value ??
    `Fix ${rejectionIssues.value.length === 1 ? "this" : "these"} and add the ${rejectedFiles.value.length > 1 ? "files" : "file"} again.`
  );
});

/** Try the refused files again as the platform they look like. */
function switchPlatform() {
  const target = suggestedPlatform.value;
  const files = rejectedFiles.value;
  if (!target || !files.length) return;
  const before = snapshot();
  rejectionOpen.value = false;
  choice.value = target;
  sheetFiles.value = files;
  confirmedName.value = null;
  importSheet(before, files.map((file) => file.name).join(" + "));
}

/** Give up on the worksheet: details come from the posters. */
function continueWithoutSheet() {
  removeSheet();
  choice.value = undefined;
}

// Bumped on every map request and on remove; stale responses are ignored.
let mapRequest = 0;

async function mapSheet(
  before: SheetSnapshot = snapshot(),
  name: string = sheetName.value,
  /** Background re-check: on failure keep the current result, no dialog. */
  recheck = false,
) {
  if (!props.bulkJobId || !sheetFiles.value.length) return;
  if (!recheck) cancelRecheck();
  checkedNamesKey = posterNamesKey.value;
  const sentNamesKey = checkedNamesKey;
  const sent = [...sheetFiles.value];
  const format = platform.value;
  const request = ++mapRequest;
  const detect = detectPlatform.value;
  detectPlatform.value = false;
  loading.value = true;
  try {
    const form = new FormData();
    for (const file of sheetFiles.value) form.append("sheet", file, file.name);
    form.append("file_names", JSON.stringify(posterNames.value));
    if (!detect) form.append("format", format);
    const data = await $fetch<PosterSheetMappingResult>(
      `/api/bulk-poster-submissions/${props.bulkJobId}/poster-sheet`,
      { method: "POST", body: form },
    );
    if (request !== mapRequest) return;
    // A worksheet the API read but can't use is refused like any other.
    const problems = data.warnings.filter((w) => w.severity === "error");
    if (!data.ok || problems.length) {
      if (recheck) return;
      const message =
        problems[0]?.message ?? "We couldn't use this spreadsheet.";
      rejectSheet(
        message,
        problems.map((w) => ({
          message: w.message,
          file: null,
          sheet: null,
          row: null,
          missing: [],
          found: [],
        })),
        before,
        name,
        { files: sent },
      );

      return;
    }
    // Dropped with the posters: the platform is the one the sheet matched.
    if (detect) {
      const matched = templatePlatform(data.template.id);
      if (!matched) {
        rejectSheet(
          "We couldn't tell which platform this worksheet is from.",
          [],
          before,
          name,
          {
            hint: "We couldn't tell which platform this worksheet is from.",
            files: sent,
            unknown: true,
          },
        );

        return;
      }
      choice.value = matched;
    }
    if (!recheck && !detect && foundBy.value === "headers")
      foundBy.value = null;
    // Read and usable: it's used straight away. Remove takes it out.
    result.value = data;
    useSheet();
    // Posters added or removed while it was read: match against them too.
    if (posterNamesKey.value !== sentNamesKey) scheduleRecheck();
  } catch (error) {
    // Stale response, or a background re-check failed: leave things as they are.
    if (request !== mapRequest || recheck) return;
    const data = (
      error as {
        data?: {
          statusMessage?: string;
          data?: {
            code?: string | null;
            detectedFormat?: string | null;
            issues?: PosterSheetIssue[];
            skippedRows?: PosterSheetSkippedRow[];
          };
        };
      }
    )?.data;
    // A sheet that looks like the other supported platform gets a switch
    // button in the dialog instead of the API's wording.
    const detected = PLATFORM_OPTIONS.find(
      (o) =>
        o.value === data?.data?.detectedFormat && o.value !== platform.value,
    );
    const switchTo =
      data?.data?.code === "format_mismatch" && detected ? detected : null;
    const message = switchTo
      ? `This isn't ${platformArticle.value} ${platformLabel.value} spreadsheet.`
      : (data?.statusMessage ?? "We couldn't read this spreadsheet.");
    // The other platform's missing columns aren't worth reading when the
    // dialog offers to switch: one line says what's wrong.
    const issues = switchTo ? [] : (data?.data?.issues ?? []);
    // None of the chosen platform's headers: likely not its export at all,
    // so a list of missing columns would only confuse.
    const unknown =
      data?.data?.code === "format_mismatch" &&
      !switchTo &&
      issues.length > 0 &&
      issues.every(
        (issue) => issue.missing.length && !hasPlatformHeaders(issue.found),
      );
    // 422 is the API reading the file and refusing it; anything else is the
    // service failing, which a retry fixes. Wrong files are the organizer's.
    // So is a sheet with every row skipped: it was read, and its decisions
    // need marking, not a look from us.
    const status = (error as { statusCode?: number })?.statusCode;
    const skippedRows = switchTo ? [] : (data?.data?.skippedRows ?? []);
    const canSend =
      !skippedRows.length &&
      (unknown ||
        (status === 422 &&
          !(issues.length && issues.every((issue) => issue.fixable))));
    // Leave out files that aren't part of the export and check the rest.
    if (csvMode.value && status === 422 && !switchTo) {
      const named = sent.filter(
        (file) =>
          !easychairCsvRole(file.name) &&
          issues.some(
            (issue) => issue.fixable && issue.message.includes(file.name),
          ),
      );
      if (named.length) {
        notifyLeftOut(named.map((file) => file.name));
        const left = sheetFiles.value.filter((file) => !named.includes(file));
        if (!left.length) {
          removeSheet();

          return;
        }
        sheetFiles.value = left;
        result.value = null;
        confirmedName.value = null;
        importSheet(snapshot());

        return;
      }
    }
    if (
      csvMode.value &&
      status === 422 &&
      !switchTo &&
      !csvAdded.value.has("submission.csv") &&
      issues.length &&
      issues.every((issue) => issue.fixable)
    ) {
      result.value = null;
      confirmedName.value = null;

      return;
    }
    rejectSheet(message, issues, before, name, {
      canSend,
      hint: switchTo
        ? `${message} It looks like ${/^[aeiou]/i.test(switchTo.label) ? "an" : "a"} ${switchTo.label} one.`
        : undefined,
      files: sent,
      switchTo: switchTo?.value,
      skippedRows,
      skipColumns: format === "easychair" ? EASYCHAIR_SKIP_COLUMNS : [],
      unknown,
    });
  } finally {
    if (request === mapRequest) loading.value = false;
  }
}

const isCsv = (file: File) => /\.(csv|tsv)$/i.test(file.name);
const isExcel = (file: File) => /\.(xlsx|xlsm|xls)$/i.test(file.name);

/** Sheet files the extraction API takes at once. */
const MAX_SHEET_FILES = 6;

/** An EasyChair CSV export, which may be added one file at a time. */
const csvMode = computed(
  () =>
    platform.value === "easychair" &&
    sheetFiles.value.length > 0 &&
    sheetFiles.value.every(isCsv),
);
/** The export files added, known by name (see easychairCsvRole). */
const csvAdded = computed(
  () =>
    new Set(
      sheetFiles.value
        .map((file) => easychairCsvRole(file.name))
        .filter((role) => role !== null),
    ),
);
/** CSV files whose names we don't know; the API reads them by their columns. */
/**
 * submission.csv: the file named so, or the file the API read the
 * submissions from (its result names the table by the CSV's name).
 */
const mainCsvFile = computed(() => {
  if (!csvMode.value) return undefined;
  const named = sheetFiles.value.find(
    (file) => easychairCsvRole(file.name) === "submission.csv",
  );
  if (named || !result.value?.ok) return named;
  const table = result.value.sheet_name?.toLowerCase();

  return sheetFiles.value.find(
    (file) => file.name.replace(/\.(csv|tsv)$/i, "").toLowerCase() === table,
  );
});
const otherCsvFiles = computed(() =>
  csvMode.value
    ? sheetFiles.value.filter(
        (file) => !easychairCsvRole(file.name) && file !== mainCsvFile.value,
      )
    : [],
);
/**
 * submission.csv is in: by its name, or, for a file we don't know by name,
 * because the API found the submissions table in it.
 */
const hasMainCsv = computed(
  () => !!mainCsvFile.value || (csvMode.value && !!result.value?.ok),
);
const csvChecklist = computed(() =>
  EASYCHAIR_CSV_FILES.map((name) => ({
    name,
    required: name === "submission.csv",
    added:
      name === "submission.csv"
        ? !!mainCsvFile.value
        : csvAdded.value.has(name),
  })),
);

/**
 * The drop zone shows until a sheet is added, and for an EasyChair CSV
 * export until all four files are in (the organizer can continue once
 * submission.csv is imported).
 */
const showDropZone = computed(() => {
  if (choice.value !== "easychair" && choice.value !== "curious") return false;
  if (loading.value) return false;
  if (!sheetFiles.value.length) return !confirmedName.value;

  return (
    csvMode.value &&
    sheetFiles.value.length < MAX_SHEET_FILES &&
    csvChecklist.value.some((file) => !file.added)
  );
});

/**
 * The files box shows while a sheet is being added. Once it's in use and
 * nothing more can be added, the one-line "imported" note is enough.
 */
const showFilesBox = computed(
  () =>
    (choice.value === "easychair" || choice.value === "curious") &&
    (showDropZone.value ||
      (sheetFiles.value.length > 0 && (loading.value || !confirmedName.value))),
);

/** Once files are added, only the way they came (Excel or CSV) is listed. */
const visibleFileOptions = computed(() => {
  const options = expectations.value.fileOptions;
  if (!sheetFiles.value.length) return options;
  const kind = sheetFiles.value.every(isCsv) ? "csv" : "excel";
  const shown = options.filter((option) => option.kind === kind);

  return shown.length ? shown : options;
});

/** The added file that fills an expected one, if any. */
function addedFile(option: FileOption, expected: { name: string }) {
  return option.kind === "excel"
    ? sheetFiles.value.find(isExcel)
    : expected.name === "submission.csv"
      ? mainCsvFile.value
      : sheetFiles.value.find(
          (file) => easychairCsvRole(file.name) === expected.name,
        );
}

/** Every file the sheet can have is in. */
const filesDone = computed(
  () => sheetFiles.value.length > 0 && !showDropZone.value,
);
const filesHeading = computed(() => {
  if (!sheetFiles.value.length)
    return `Expected files and format from ${platformLabel.value}`;
  if (csvMode.value && !hasMainCsv.value)
    return "Add submission.csv to continue";
  if (!filesDone.value) return "Add the other CSV files if you have them";

  return "Files added";
});

function onSheetSelected(dropped: File[], withPosters = false) {
  if (!dropped.length) return;
  // Added under a card: the platform is the one chosen, unless these are
  // more files for a CSV export that came in with the posters.
  if (!withPosters && !(csvMode.value && dropped.every(isCsv)))
    foundBy.value = null;
  routedNames.value = withPosters ? dropped.map((file) => file.name) : [];
  // We keep the files ourselves, so the next drop starts empty.
  uploadRef.value?.clearFiles();
  const before = snapshot();
  // More CSV files for an EasyChair export already started: add them,
  // replacing the same file ("submission (1).csv" replaces submission.csv).
  const adding = csvMode.value && dropped.every(isCsv);
  // The last of the same file wins, within this drop and against the files
  // already in, so no file is sent twice or hidden behind another.
  let files = latestOfEachFile([
    ...(adding ? sheetFiles.value : []),
    ...dropped,
  ]);
  // Too many CSV files: leave out the newest unrecognized ones.
  if (files.length > MAX_SHEET_FILES && files.every(isCsv)) {
    const unknown = files.filter((file) => !easychairCsvRole(file.name));
    const leftOut = unknown.slice(-(files.length - MAX_SHEET_FILES));
    files = files.filter((file) => !leftOut.includes(file));
    notifyLeftOut(leftOut.map((file) => file.name));
  }
  // The CSV files are the workbook's sheets, so a mix of both is ambiguous.
  if (files.some(isExcel) && files.some(isCsv)) {
    rejectSheet(
      "Add either the Excel workbook or the CSV files, not both.",
      [],
      before,
      dropped.map((file) => file.name).join(" + "),
      {
        hint: "Add either the Excel workbook or the CSV files, not both.",
        files,
        canSend: false,
      },
    );

    return;
  }
  // Several files only make sense as one export split over CSV/TSV files.
  const split = files.length > 1 && files.every(isCsv);
  // One workbook at a time: the last one is used, the others are named.
  if (!split && files.length > 1) {
    notifyLeftOut(
      files.slice(0, -1).map((file) => file.name),
      `Only one Excel workbook can be imported at a time, so we used ${files.at(-1)?.name ?? "the last one"}.`,
    );
  }
  sheetFiles.value = split ? files : files.slice(-1);
  if (withPosters)
    routedNames.value = sheetFiles.value.map((file) => file.name);
  confirmedName.value = null;
  importSheet(before, dropped.map((file) => file.name).join(" + "));
}

/**
 * Map the files, or wait while an EasyChair CSV export has only its other
 * files. A CSV file we don't know by name is sent: the API finds the
 * submissions table by its columns, or says which file is missing.
 */
function importSheet(before: SheetSnapshot = snapshot(), name?: string) {
  if (
    csvMode.value &&
    !csvAdded.value.has("submission.csv") &&
    !otherCsvFiles.value.length
  ) {
    result.value = null;
    if (props.bulkJobId) void clearPendingPosterSheet(props.bulkJobId);

    return;
  }
  mapSheet(before, name);
}

/** Take one added file out (the sheet, or one file of a CSV export). */
function removeFile(name: string) {
  const left = sheetFiles.value.filter((file) => file.name !== name);
  if (!left.length) {
    removeSheet();

    return;
  }
  // The removal stands even if the files left are refused: a refusal goes
  // back to this state (file gone, nothing imported), not to before it.
  sheetFiles.value = left;
  confirmedName.value = null;
  result.value = null;
  importSheet(snapshot());
}

/** Keep the imported worksheet for the metadata step. */
function useSheet() {
  if (!props.bulkJobId || !result.value?.ok || !sheetFiles.value.length) return;
  // Only what the skipped rows box shows: the counts and rows, the columns
  // they name and whether any row said accept.
  const skipped: PosterSheetSkipped = {
    skipped: result.value.skipped,
    skipped_rows: result.value.skipped_rows,
    mapping: result.value.mapping
      .filter(({ field }) => field === "decision" || field === "deleted")
      .map(({ column, field }) => ({ column, field })),
    warnings: result.value.warnings.filter(
      ({ code }) => code === "no_decisions",
    ),
  };
  void writePendingPosterSheet(props.bulkJobId, {
    sheetFileName: sheetName.value,
    confirmedAt: new Date().toISOString(),
    template: result.value.template,
    sheets: result.value.sheets,
    matchRows: result.value.match_rows,
    pairs: result.value.pairs ?? [],
    hints: result.value.hints,
    titleMatches: {},
    browserFileNames: [...posterNames.value],
    orcidLookups: readPendingPosterSheet(props.bulkJobId)?.orcidLookups,
    skipped,
  });
  keptSkipped.value = skipped;
  confirmedName.value = sheetName.value;
}

/** Posters in the sheet: rows linked to a file plus rows to match by title. */
const sheetRowCount = computed(
  () =>
    (result.value?.pairs?.length ?? 0) + (result.value?.match_rows.length ?? 0),
);

/**
 * Posters with no worksheet row, when that's already certain: every row is
 * linked to a file by name or number, so none waits for title matching.
 * Null while some rows still wait to be matched by title after extraction.
 */
const postersWithoutRow = computed<string[] | null>(() => {
  const mapped = result.value;
  if (!mapped || mapped.match_rows?.length) return null;
  const linked = new Set(
    (mapped.pairs ?? []).map((pair) => pair.file_name.toLowerCase()),
  );

  return posterNames.value.filter((name) => !linked.has(name.toLowerCase()));
});

/**
 * Rows that can't get a poster: every uploaded poster is already linked, so
 * the unmatched rows have nothing left to title-match. Null if not certain.
 */
const rowsWithoutPoster = computed(() => {
  const mapped = result.value;
  if (!mapped?.match_rows?.length || !posterNames.value.length) {
    return null;
  }
  const linked = new Set(
    (mapped.pairs ?? []).map((pair) => pair.file_name.toLowerCase()),
  );
  const allLinked = posterNames.value.every((name) =>
    linked.has(name.toLowerCase()),
  );

  return allLinked ? mapped.match_rows : null;
});

// e.g. "#884 · Title", or "Row 4 · Title" when there's no submission number
function sheetRowLabel(row: { row: number; number: string; title: string }) {
  const where = row.number ? `#${row.number}` : `Row ${row.row}`;

  return row.title ? `${where} · ${row.title}` : where;
}

/** How the uploaded posters and the worksheet's rows line up, when they don't. */
const posterCountNote = computed(() => {
  const posters = (n: number) => `${n} ${n === 1 ? "poster" : "posters"}`;
  const missing = postersWithoutRow.value;
  if (missing) {
    if (!missing.length) return null;
    const one = missing.length === 1;

    return `We couldn't find ${posters(missing.length)} in your spreadsheet. ${one ? "Its" : "Their"} details will be extracted from the ${one ? "poster" : "posters"}.`;
  }

  const leftover = rowsWithoutPoster.value;
  if (leftover?.length) {
    const one = leftover.length === 1;

    return `We couldn't find a poster for ${one ? "1 row" : `${leftover.length} rows`} in your spreadsheet, so ${one ? "it" : "they"} won't be used. If you meant to include ${one ? "that poster" : "those posters"}, add ${one ? "it" : "them"} above.`;
  }

  const uploaded = posterNames.value.length;
  const inSheet = sheetRowCount.value;
  if (!uploaded || !inSheet || uploaded === inSheet) return null;

  return `Your spreadsheet has ${inSheet} ${inSheet === 1 ? "row" : "rows"} for ${posters(uploaded)}. Once the posters are read, we'll match rows to posters by title. Posters without a row use details extracted from the poster, and rows without a poster won't be used.`;
});

/** How an organizer gets a skipped but wanted row in. */
const IMPORT_IT = "To import it, mark it accepted and add the worksheet again.";

/**
 * A decision word after "not" or "never" ("not rejected", "not under
 * review"), which then means the opposite. "Not yet reviewed" is still open
 * and "not accepted" is a no, so those don't match.
 */
const NEGATED_DECISION =
  /\b(?:not|never)\s+(?:(?!accept|yet\b)\w+\s+)?(?:withdr|cancel|reject|declin|pending|undecided|review|wait ?list|on hold|tentative)\w*/g;

/**
 * Why a skipped row's decision left it out, as a label and a sentence.
 * Follows how the extraction API reads the Decision column: a final no
 * (rejected, declined, withdrawn, cancelled, not accepted), still open
 * (pending, under review, "accept?"), or blank. Blank and open values are
 * only skipped once another row says accept, so their sentences say so.
 * Negated words are dropped first: "not rejected" just doesn't say accept.
 */
function decisionReason(decision: string) {
  if (!decision) {
    return {
      why: "No decision",
      explain: `Other rows say accept, but this one is blank. ${IMPORT_IT}`,
    };
  }
  const value = decision.toLowerCase().replace(NEGATED_DECISION, " ");
  if (/withdr/.test(value)) {
    return {
      why: "Withdrawn",
      explain: "The submission was withdrawn, so it won't be presented.",
    };
  }
  if (/cancel/.test(value)) {
    return {
      why: "Cancelled",
      explain: "The submission was cancelled, so it won't be presented.",
    };
  }
  const open =
    /pending|undecided|to be decided|\btbd\b|review|wait ?list|on hold|tentative|\byet\b|\?/.test(
      value,
    );
  const notAccepted =
    /\b(?:not|non|un)\b[\s\w-]{0,15}?accept|\b(?:non|un)-?accept/.test(value);
  if (/reject|declin/.test(value) || (notAccepted && !open)) {
    return {
      why: "Rejected",
      explain: "The conference didn't accept this submission.",
    };
  }

  return open
    ? {
        why: "Still undecided",
        explain: `The decision isn't final yet. ${IMPORT_IT}`,
      }
    : {
        why: "Not marked accepted",
        explain: `It doesn't say accept, so it can't count as accepted. ${IMPORT_IT}`,
      };
}

/**
 * Why a worksheet row was skipped, as a label and a sentence on the cause
 * and any fix, and the cell that decided it, in the sheet's own terms
 * (Decision column: "reject"). A column whose name isn't known (a refused
 * Curious sheet, see EASYCHAIR_SKIP_COLUMNS) isn't named: only its value is
 * shown.
 */
function skippedRowReason(row: PosterSheetSkippedRow, mapping: SkipColumns) {
  const header = (field: string) =>
    mapping.find((column) => column.field === field)?.column || null;
  const value = row.detail?.trim() ?? "";
  const cell = (column: string | null) =>
    column
      ? `${column} column: ${value ? `"${value}"` : "blank"}`
      : value
        ? `"${value}"`
        : "Blank";

  if (row.reason === "talk_only") {
    return {
      why: "Talk only",
      explain: "It was submitted as a talk, so there's no poster to import.",
      cell: `Submission type: "${value || "TALK ONLY"}"`,
    };
  }
  if (row.reason === "deleted") {
    const column = header("deleted");
    // Without the column's name, the cell may still say which it is.
    const withdrawn = /withdr/i.test(column ?? value);
    if (!column && !withdrawn) {
      return {
        why: "Deleted or withdrawn",
        explain:
          "The worksheet marks it deleted or withdrawn, so it won't be presented.",
        cell: cell(column),
      };
    }

    return withdrawn
      ? {
          why: "Withdrawn",
          explain: "The submission was withdrawn, so it won't be presented.",
          cell: cell(column),
        }
      : {
          why: "Deleted",
          explain:
            "The submission was deleted, so it's no longer part of the conference.",
          cell: cell(column),
        };
  }

  return {
    ...decisionReason(value),
    cell: cell(header("decision")),
  };
}

// e.g. "#22 · Urban heat islands at night"
function skippedRowPoster(row: PosterSheetSkippedRow) {
  return (
    [row.number ? `#${row.number}` : null, row.title]
      .filter(Boolean)
      .join(" · ") || "No number or title"
  );
}

/**
 * Rows left out because they aren't accepted posters, listed so the
 * organizer can check none was dropped by mistake. The extraction API lists
 * up to 200 rows; older versions send only the counts.
 */
const skippedSummary = computed(() => {
  const mapped = keptSkipped.value;
  const counts = mapped?.skipped;
  if (!mapped || !counts) return null;
  const total = counts.not_accepted + counts.deleted + counts.talk_only;
  if (!total) return null;

  const parts = (
    [
      [counts.not_accepted, "not accepted"],
      [counts.deleted, "deleted"],
      [counts.talk_only, "talk only"],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, why]) => `${count} ${why}`);
  const rows = (mapped.skipped_rows ?? []).map((row) => ({
    row: row.row,
    poster: skippedRowPoster(row),
    ...skippedRowReason(row, mapped.mapping),
  }));

  // What the Decision column is and how it picks rows, for organizers who
  // never looked at it.
  const decision =
    mapped.mapping.find((column) => column.field === "decision")?.column ||
    "Decision";
  const rules: string[] = [];
  if (counts.not_accepted) {
    rules.push(
      `The ${decision} column shows whether the conference accepted each submission.`,
      mapped.warnings.some((warning) => warning.code === "no_decisions")
        ? "No row says accept yet, so every row is imported except rejected or withdrawn ones."
        : "Because some rows say accept, only those rows are imported.",
    );
  }
  if (counts.deleted || counts.talk_only) {
    rules.push("Deleted submissions and talks are always left out.");
  }

  return {
    heading: `${total} ${total === 1 ? "row" : "rows"} in your worksheet ${total === 1 ? "was" : "were"} skipped: ${parts.join(", ")}.`,
    rule: rules.join(" "),
    rows,
    unlisted: rows.length ? total - rows.length : 0,
  };
});

/** The API lists at most this many skipped rows (SKIPPED_ROWS_LISTED). */
const SKIPPED_ROWS_LISTED = 200;

/** A sheet refused because every row was skipped: each row and why. */
const rejectionSkipped = computed(() =>
  rejectionSkippedRows.value.map((row) => ({
    row: row.row,
    poster: skippedRowPoster(row),
    ...skippedRowReason(row, rejectionSkipColumns.value),
  })),
);

/** The refused sheet's Decision column by name, or described if unknown. */
const rejectionDecisionColumn = computed(() => {
  const column = rejectionSkipColumns.value.find(
    ({ field }) => field === "decision",
  )?.column;

  return column ? `The ${column} column` : "Your worksheet's decision column";
});

/** Poster fields a worksheet column can fill, in plain words. */
const FIELD_LABELS: Record<string, string> = {
  title: "Title",
  authors: "Authors",
  affiliations: "Affiliations",
  abstract: "Abstract",
  keywords: "Keywords",
  track: "Track (as a keyword)",
  language: "Language",
  domain: "Research field",
  website: "Website (as a related link)",
  doi: "DOI",
};
/** Fields a worksheet has that the poster record keeps no place for. */
const NOT_SAVED_FIELDS = new Set([
  "contact_name",
  "contact_email",
  "social",
  "comment",
]);

/**
 * What we read from the imported worksheet, shown under it: the platform and
 * how we knew it, where the rows are, how they link to posters, the fields
 * they fill and the rows left out. Null after a reload, when only the rows
 * are kept.
 */
const importSummary = computed(() => {
  const mapped = result.value;
  if (!mapped?.ok || !confirmedName.value) return null;

  const fills = [
    ...new Set(
      mapped.mapping.flatMap((column) =>
        column.stored && column.field && FIELD_LABELS[column.field]
          ? [FIELD_LABELS[column.field]!]
          : [],
      ),
    ),
  ];
  const notSaved = mapped.mapping
    .filter((column) => column.field && NOT_SAVED_FIELDS.has(column.field))
    .map((column) => column.column);

  const authorsFrom = !mapped.authors_table
    ? null
    : csvMode.value
      ? "author.csv"
      : `the ${mapped.authors_table} sheet`;
  const readFrom = [
    csvMode.value
      ? (mainCsvFile.value?.name ?? mapped.sheet_name)
      : `${mapped.sheet_name} sheet`,
    `headers in row ${mapped.header_row}`,
  ].join(", ");

  const link = mapped.file_column;
  const waiting = mapped.match_rows.length;
  const linkText = !link
    ? "No header names the poster files, so we'll match rows to posters by title once the posters are read."
    : link.method === "number"
      ? `By the number in the "${link.column}" column: a poster file whose name starts with it, like 17.pdf or 17_smith.pdf, gets that row.`
      : `By the poster file names in the "${link.column}" column.`;
  const waitingText =
    link && waiting
      ? `${waiting === 1 ? "1 row isn't" : `${waiting} rows aren't`} linked to a file yet. We'll match ${waiting === 1 ? "it" : "them"} by title once the posters are read.`
      : null;

  const skippedParts = (
    [
      [mapped.skipped.not_accepted, "not accepted"],
      [mapped.skipped.deleted, "deleted"],
      [mapped.skipped.talk_only, "talk only"],
    ] as const
  )
    .filter(([count]) => count > 0)
    .map(([count, why]) => `${count} ${why}`);
  const skippedTotal =
    mapped.skipped.not_accepted +
    mapped.skipped.deleted +
    mapped.skipped.talk_only;
  const skippedRows = (mapped.skipped_rows ?? []).map((row) => ({
    row: row.row,
    poster: [row.number ? `#${row.number}` : null, row.title]
      .filter(Boolean)
      .join(" "),
    why:
      row.reason === "not_accepted"
        ? `not accepted (${row.detail ? `decision: ${row.detail}` : "no decision"})`
        : row.reason === "talk_only"
          ? "talk only"
          : "deleted",
  }));

  const missing = postersWithoutRow.value;
  const rows = sheetRowCount.value;

  return {
    platform: `${platformLabel.value}, ${
      foundBy.value === "headers"
        ? "recognized from its headers"
        : foundBy.value === "csv"
          ? "since CSV files are EasyChair's export"
          : "as you chose"
    }`,
    readFrom: authorsFrom
      ? `${readFrom}. Author details from ${authorsFrom}.`
      : readFrom,
    linkText,
    waitingText,
    fills,
    notSaved,
    skipped: skippedTotal
      ? `${skippedTotal} ${skippedTotal === 1 ? "row" : "rows"}: ${skippedParts.join(", ")}`
      : null,
    skippedRows,
    skippedUnlisted: skippedRows.length ? skippedTotal - skippedRows.length : 0,
    stats: [
      {
        label: rows === 1 ? "Row in your worksheet" : "Rows in your worksheet",
        value: rows,
      },
      { label: "Linked to a poster file", value: mapped.pairs?.length ?? 0 },
      missing
        ? {
            label:
              missing.length === 1
                ? "Poster not in your worksheet"
                : "Posters not in your worksheet",
            value: missing.length,
          }
        : { label: "Rows to match by title", value: waiting },
    ],
  };
});

function removeSheet() {
  // Drop any pending or in-flight map so it can't bring the sheet back.
  cancelRecheck();
  mapRequest++;
  loading.value = false;
  if (props.bulkJobId) void clearPendingPosterSheet(props.bulkJobId);
  sheetFiles.value = [];
  result.value = null;
  confirmedName.value = null;
  keptSkipped.value = null;
  rejectionIssues.value = [];
  rejectionSkippedRows.value = [];
  rejectionOpen.value = false;
  routedNames.value = [];
  detectPlatform.value = false;
  foundBy.value = null;
  uploadRef.value?.clearFiles();
}

// The refusal message goes once the organizer acts on it.
watch([choice, confirmedName, sheetFiles, heldAt], () => {
  stepProblem.value = null;
});

// Debounce for re-checking the sheet after the poster list changes.
const RECHECK_DELAY_MS = 1000;
let recheckTimer: ReturnType<typeof setTimeout> | undefined;

function cancelRecheck() {
  clearTimeout(recheckTimer);
  recheckTimer = undefined;
}

// Sorted so a file moving from "uploading" to "stored" doesn't look like a change.
const posterNamesKey = computed(() =>
  posterNames.value
    .map((name) => name.toLowerCase())
    .sort()
    .join("\n"),
);
// Poster list the sheet was last mapped against.
let checkedNamesKey: string | null = null;

/** Re-map the sheet against the current posters, once uploads are done. */
function scheduleRecheck() {
  cancelRecheck();
  if (props.postersUploading || posterNamesKey.value === checkedNamesKey)
    return;
  if (!sheetFiles.value.length || !result.value) return;
  recheckTimer = setTimeout(() => {
    recheckTimer = undefined;
    if (!sheetFiles.value.length || !result.value) return;
    mapSheet(undefined, undefined, true);
  }, RECHECK_DELAY_MS);
}

// Re-map the sheet when the poster list changes, but only once uploads are done.
watch([posterNamesKey, () => props.postersUploading], scheduleRecheck);

onBeforeUnmount(cancelRecheck);
watch(
  [
    () => sheetFiles.value.length,
    () => confirmedName.value,
    () => heldAt.value,
  ],
  (values) => {
    if (values.some(Boolean)) worksheetExpanded.value = true;
  },
  { immediate: true },
);
</script>

<template>
  <details
    class="border-default space-y-4 rounded-xl border p-4"
    :open="worksheetExpanded"
    @toggle="worksheetExpanded = ($event.target as HTMLDetailsElement).open"
  >
    <summary
      class="flex cursor-pointer list-none items-center gap-3 text-sm font-medium"
    >
      <UIcon name="i-lucide-file-spreadsheet" class="text-primary size-5" />

      Conference spreadsheet<UBadge
        color="neutral"
        variant="subtle"
        size="sm"
        label="Optional"
      />

      <UIcon
        name="i-lucide-chevron-down"
        class="ml-auto size-4 transition-transform"
        :class="worksheetExpanded ? 'rotate-180' : ''"
      />
    </summary>
    <!-- Held: the team has the worksheet; the batch waits on this step -->
    <div
      v-if="heldAt"
      class="space-y-2 rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-sm [overflow-wrap:anywhere] dark:border-amber-900 dark:bg-amber-950/20"
      role="status"
    >
      <template v-if="heldReason === 'unsupported_platform'">
        <p class="flex items-start gap-2 font-semibold">
          <UIcon
            name="i-lucide-clock"
            class="mt-0.5 size-4 shrink-0 text-amber-600"
          />
          We have your {{ heldPlatform || "platform's" }} spreadsheets
        </p>

        <p>
          Thanks for sending them. We'll get back to you by {{ heldUntil }}, and
          the batch stays on this step until then.
        </p>
      </template>

      <template v-else>
        <p class="flex items-start gap-2 font-semibold">
          <UIcon
            name="i-lucide-clock"
            class="mt-0.5 size-4 shrink-0 text-amber-600"
          />
          We're looking into issues with your spreadsheet
        </p>

        <p>
          Thanks for sending it. This batch is on hold while we look into why we
          couldn't read your spreadsheet. We'll email you by
          {{ heldUntil }}, and the batch stays on this step until then.
        </p>

        <p class="text-muted">
          Once we've emailed you, come back here and add your spreadsheet again
          (the fixed file from our email, if we send one).
        </p>
      </template>
    </div>

    <template v-else>
      <UAlert
        v-if="holdReleased"
        color="success"
        variant="subtle"
        icon="i-lucide-circle-check"
        :title="
          releasedReason === 'unsupported_platform'
            ? 'You can continue'
            : 'Your spreadsheet is ready to add'
        "
        :description="
          releasedReason === 'unsupported_platform'
            ? `If our email says we now support your platform, add your worksheet below under that option. Otherwise just continue, and we'll read the details from your posters.`
            : 'Add your worksheet again below, using the option from our email.'
        "
        close
        @update:open="holdReleased = false"
      />

      <fieldset
        v-if="!confirmedName"
        :disabled="sheetFiles.length > 0 || loading"
        class="space-y-3 disabled:opacity-60"
      >
        <legend class="mb-3 text-sm font-medium">Conference platform</legend>

        <p class="text-muted text-sm">
          Use your conference export to fill in titles, authors and other
          details. Without one, continue and we'll read the details from your
          posters.
        </p>

        <div class="grid gap-3 md:grid-cols-3">
          <label
            v-for="option in CHOICE_OPTIONS"
            :key="option.value"
            class="focus-within:ring-primary cursor-pointer rounded-xl border p-4 focus-within:ring-2 has-disabled:cursor-not-allowed"
            :class="
              choice === option.value
                ? 'border-primary bg-primary/5'
                : 'border-default hover:border-primary/50'
            "
            ><input
              v-model="choice"
              type="radio"
              name="poster-worksheet-platform"
              :value="option.value"
              class="sr-only"
            />

            <span class="flex items-center gap-2"
              ><UIcon
                :name="
                  option.value === 'easychair'
                    ? 'i-lucide-file-spreadsheet'
                    : option.value === 'curious'
                      ? 'i-lucide-presentation'
                      : 'i-lucide-circle-help'
                "
                class="text-primary size-5" />

              <span class="font-medium">{{ option.label }}</span>

              <UIcon
                :name="
                  choice === option.value
                    ? 'i-lucide-circle-check'
                    : 'i-lucide-circle'
                "
                class="ml-auto size-4"
            /></span>

            <span class="text-muted mt-2 block text-sm">{{
              option.description
            }}</span></label
          >
        </div>
      </fieldset>

      <p v-if="!confirmedName && sheetFiles.length" class="text-muted text-xs">
        Remove your spreadsheet files to choose a different option.
      </p>

      <!-- Undo a platform choice; set apart from the cards so it's easy to spot -->
      <div
        v-if="choice && !confirmedName && !sheetFiles.length"
        class="border-default bg-elevated/50 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed px-4 py-3"
      >
        <p class="flex items-center gap-2 text-sm font-medium">
          <UIcon name="i-lucide-file-x" class="text-muted size-5 shrink-0" />
          No worksheet after all?
        </p>

        <UButton
          color="neutral"
          variant="outline"
          icon="i-lucide-x"
          label="Clear choice, I don't have a worksheet"
          @click="choice = undefined"
        />
      </div>

      <!-- Worksheet files that came in with the posters -->
      <div
        v-if="routedNames.length && sheetFiles.length && !confirmedName"
        class="flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50/60 px-3 py-2 text-sm dark:border-sky-900 dark:bg-sky-950/20"
        role="status"
      >
        <UIcon
          :name="loading ? 'i-lucide-loader-circle' : 'i-lucide-info'"
          class="size-4 shrink-0 text-sky-600 dark:text-sky-400"
          :class="{ 'animate-spin': loading }"
        />

        <span class="min-w-0 flex-1">
          <span class="font-medium">{{ routedNames.join(", ") }}</span>
          {{
            loading
              ? routedNames.length === 1
                ? "came in with your posters. Reading it…"
                : "came in with your posters. Reading them…"
              : routedNames.length === 1
                ? "came in with your posters, so we added it here."
                : "came in with your posters, so we added them here."
          }}
        </span>
      </div>

      <p
        v-if="stepProblem"
        class="text-error flex items-center gap-2 text-sm"
        role="alert"
      >
        <UIcon name="i-lucide-circle-alert" class="size-4 shrink-0" />
        {{ stepProblem }}
      </p>

      <!-- Other platform: send the worksheets to the team (holds the batch).
           No worksheet to send? Clear the choice, or just continue. -->
      <div
        v-if="choice === 'other' && !confirmedName"
        class="border-default bg-elevated/40 space-y-4 rounded-lg border p-3 text-sm sm:p-4"
      >
        <p>
          Send us your worksheet and we'll look into supporting your platform.
          Nothing to send? Just Save and Continue, and we'll read each poster's
          details from the poster.
        </p>

        <form class="space-y-3" @submit.prevent="sendOtherPlatform">
          <UFormField label="Conference platform" required>
            <UInput
              v-model="otherPlatformName"
              placeholder="e.g. Oxford Abstracts, ConfTool"
              :maxlength="100"
              required
              class="w-full"
            />
          </UFormField>

          <UFormField
            label="Spreadsheet files"
            required
            :error="
              tooManyOtherFiles
                ? `Add up to ${MAX_CONFERENCE_WORKSHEET_FILES} files.`
                : undefined
            "
          >
            <UiFileUpload
              ref="otherUploadRef"
              variant="compact"
              multiple
              title="Drag and drop your spreadsheets here"
              :hint="`Up to ${MAX_CONFERENCE_WORKSHEET_FILES} files. Spreadsheet, CSV, TSV, JSON or XML, up to 10 MB each.`"
              :accept="CONFERENCE_WORKSHEET_ACCEPT"
              :validate-file="conferenceWorksheetRejection"
              class="min-h-56"
              @on-change="otherFiles = $event"
            />
          </UFormField>

          <WorksheetContactEmail v-model:email="contactEmail" />

          <SubmissionHoldNotice
            v-model:acknowledged="holdAcknowledged"
            description="Sending your spreadsheets locks this batch on this step until we've looked into your platform and emailed you, within 7 days."
          />

          <UButton
            type="submit"
            label="Send it to us"
            icon="i-lucide-send"
            color="primary"
            :loading="sendingToTeam"
            :disabled="
              !otherPlatformName.trim() ||
              !otherFiles.length ||
              tooManyOtherFiles ||
              !contactReady
            "
          />

          <p v-if="sendError" class="text-error" role="alert">
            {{ sendError }}
          </p>
        </form>
      </div>

      <!-- The worksheet in use, and what we read from it -->
      <section
        v-if="confirmedName"
        class="overflow-hidden rounded-lg border border-green-200 bg-green-50/60 text-sm dark:border-green-900 dark:bg-green-950/20"
        aria-label="Worksheet imported"
      >
        <div class="flex items-center gap-2 px-3 py-2">
          <UIcon
            name="i-lucide-circle-check"
            class="text-success size-4 shrink-0"
          />

          <span class="min-w-0 flex-1" :title="confirmedName">
            <span class="font-medium [overflow-wrap:anywhere]">
              {{ confirmedName }}
            </span>
            {{
              routedNames.length
                ? "came in with your posters and was imported"
                : "imported"
            }}
            <template v-if="choice === 'easychair' || choice === 'curious'">
              as {{ platformArticle }} {{ platformLabel }} worksheet
            </template>
          </span>

          <UButton
            size="xs"
            color="neutral"
            variant="ghost"
            label="Remove"
            @click="removeSheet"
          />
        </div>

        <div
          v-if="importSummary"
          class="space-y-3 border-t border-green-200 bg-white/70 p-3 dark:border-green-900 dark:bg-neutral-900/40"
        >
          <dl class="grid grid-cols-3 gap-2">
            <div
              v-for="stat in importSummary.stats"
              :key="stat.label"
              class="border-default bg-default rounded-md border px-3 py-2"
            >
              <dt class="text-muted text-xs">{{ stat.label }}</dt>

              <dd class="text-highlighted text-lg font-semibold">
                {{ stat.value }}
              </dd>
            </div>
          </dl>

          <dl class="grid gap-x-4 gap-y-2 sm:grid-cols-[10rem_1fr]">
            <dt class="text-muted font-medium">Platform</dt>

            <dd>{{ importSummary.platform }}</dd>

            <dt class="text-muted font-medium">Read from</dt>

            <dd>{{ importSummary.readFrom }}</dd>

            <dt class="text-muted font-medium">How rows find posters</dt>

            <dd>
              {{ importSummary.linkText }}
              <span v-if="importSummary.waitingText" class="text-muted block">
                {{ importSummary.waitingText }}
              </span>
            </dd>

            <template v-if="importSummary.fills.length">
              <dt class="text-muted font-medium">Fills in</dt>

              <dd class="flex flex-wrap gap-1">
                <UBadge
                  v-for="field in importSummary.fills"
                  :key="field"
                  color="success"
                  variant="subtle"
                  :label="field"
                />
              </dd>
            </template>

            <template v-if="importSummary.notSaved.length">
              <dt class="text-muted font-medium">Read, not saved</dt>

              <dd>{{ importSummary.notSaved.join(", ") }}</dd>
            </template>
          </dl>
        </div>
      </section>

      <!-- Rows left out of the import, and why, to check nothing was missed -->
      <div
        v-if="confirmedName && skippedSummary"
        class="border-default bg-elevated/40 rounded-lg border p-3 text-sm"
      >
        <p class="flex items-start gap-2">
          <UIcon
            name="i-lucide-list-x"
            class="text-muted mt-0.5 size-4 shrink-0"
          />

          <span>
            {{ skippedSummary.heading }}
            <span v-if="skippedSummary.rule" class="text-muted mt-1 block">
              {{ skippedSummary.rule }}
            </span>
          </span>
        </p>

        <BulkPosterSkippedRows
          v-if="skippedSummary.rows.length"
          :rows="skippedSummary.rows"
          class="mt-2"
        />

        <p v-if="skippedSummary.unlisted > 0" class="text-muted mt-1 text-xs">
          And {{ skippedSummary.unlisted }} more.
        </p>
      </div>

      <!-- Posters and rows don't line up: one line, plus the posters without
           a row when that's already certain -->
      <div
        v-if="confirmedName && posterCountNote"
        class="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-sm dark:border-amber-900/60 dark:bg-amber-950/20"
      >
        <p class="flex items-start gap-2 text-amber-800 dark:text-amber-300">
          <UIcon
            name="i-lucide-triangle-alert"
            class="mt-0.5 size-4 shrink-0"
          />
          {{ posterCountNote }}
        </p>

        <ul
          v-if="postersWithoutRow?.length"
          class="mt-2 max-h-32 divide-y divide-amber-100 overflow-y-auto rounded-md border border-amber-200/70 bg-white/70 text-xs dark:divide-amber-900/40 dark:border-amber-900/60 dark:bg-neutral-900/40"
          aria-label="Posters not in your spreadsheet"
        >
          <li
            v-for="name in postersWithoutRow"
            :key="name"
            class="truncate px-2.5 py-1 font-mono"
            :title="name"
          >
            {{ name }}
          </li>
        </ul>

        <ul
          v-if="rowsWithoutPoster?.length"
          class="mt-2 max-h-32 divide-y divide-amber-100 overflow-y-auto rounded-md border border-amber-200/70 bg-white/70 text-xs dark:divide-amber-900/40 dark:border-amber-900/60 dark:bg-neutral-900/40"
          aria-label="Spreadsheet rows without a poster"
        >
          <li
            v-for="row in rowsWithoutPoster"
            :key="row.row_key"
            class="truncate px-2.5 py-1"
            :title="sheetRowLabel(row)"
          >
            {{ sheetRowLabel(row) }}
          </li>
        </ul>
      </div>

      <div
        v-if="showFilesBox"
        class="grid items-start gap-4 lg:grid-cols-[minmax(14rem,0.8fr)_minmax(0,1.2fr)]"
      >
        <UiFileUpload
          v-if="showDropZone"
          ref="uploadRef"
          variant="compact"
          multiple
          hide-file-list
          :title="
            !sheetFiles.length
              ? `Add your ${platformLabel} spreadsheet`
              : hasMainCsv
                ? 'Add more CSV files'
                : 'Add submission.csv'
          "
          :accept="SHEET_ACCEPT"
          class="min-h-40"
          @on-change="onSheetSelected"
        />

        <!-- Expected files and format, ticked off as they're added -->
        <section
          class="border-default bg-elevated/40 space-y-3 rounded-lg border p-3 text-sm sm:p-4"
          :aria-label="filesHeading"
        >
          <p class="flex items-center gap-2 font-semibold">
            <UIcon
              :name="filesDone ? 'i-lucide-circle-check' : 'i-lucide-info'"
              class="size-4 shrink-0"
              :class="filesDone ? 'text-success' : 'text-primary'"
            />
            {{ filesHeading }}
          </p>

          <div>
            <div class="flex flex-col gap-2 sm:flex-row sm:items-stretch">
              <template
                v-for="(option, index) in visibleFileOptions"
                :key="option.label"
              >
                <!-- OR between the ways to send the sheet -->
                <div
                  v-if="index"
                  class="flex items-center gap-2 sm:flex-col"
                  aria-hidden="true"
                >
                  <span
                    class="h-px flex-1 bg-gray-200 sm:h-auto sm:w-px dark:bg-gray-700"
                  />

                  <span
                    class="bg-primary/10 text-primary rounded-full px-2 py-0.5 text-xs font-bold tracking-wide"
                  >
                    OR
                  </span>

                  <span
                    class="h-px flex-1 bg-gray-200 sm:h-auto sm:w-px dark:bg-gray-700"
                  />
                </div>

                <div
                  class="border-default bg-default flex-1 rounded-md border p-3"
                >
                  <p class="flex items-center gap-2 font-medium">
                    <span v-if="index" class="sr-only">Or</span>

                    <UIcon
                      :name="option.icon"
                      class="text-muted size-4 shrink-0"
                    />
                    {{ option.label }}
                  </p>

                  <ul
                    class="mt-2 divide-y divide-gray-200 dark:divide-gray-700"
                  >
                    <li
                      v-for="file in option.files"
                      :key="file.name"
                      class="flex flex-wrap items-center gap-x-2 gap-y-1 py-2 first:pt-0 last:pb-0"
                    >
                      <UIcon
                        :name="
                          addedFile(option, file)
                            ? 'i-lucide-circle-check'
                            : 'i-lucide-circle'
                        "
                        class="size-4 shrink-0"
                        :class="
                          addedFile(option, file)
                            ? 'text-success'
                            : 'text-dimmed'
                        "
                        :aria-label="
                          addedFile(option, file) ? 'Added' : 'Not added'
                        "
                      />

                      <span
                        class="min-w-0 flex-1 truncate font-mono text-xs"
                        :title="addedFile(option, file)?.name ?? file.name"
                      >
                        {{ addedFile(option, file)?.name ?? file.name }}
                      </span>

                      <UButton
                        v-if="addedFile(option, file)"
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        icon="i-lucide-x"
                        :disabled="loading"
                        :aria-label="`Remove ${addedFile(option, file)!.name}`"
                        @click="removeFile(addedFile(option, file)!.name)"
                      />

                      <template v-else>
                        <UBadge
                          size="sm"
                          variant="subtle"
                          :color="file.required ? 'primary' : 'neutral'"
                          :label="file.required ? 'Required' : 'Optional'"
                        />

                        <div class="w-full space-y-2 pl-6">
                          <p class="text-muted">{{ file.about }}</p>

                          <div class="flex flex-wrap items-center gap-1">
                            <span class="text-muted text-xs font-medium">
                              {{
                                file.sheet
                                  ? `${file.sheet} sheet headers:`
                                  : "Headers:"
                              }}
                            </span>

                            <code
                              v-for="header in headerNames(file.headers)"
                              :key="header"
                              class="bg-elevated text-highlighted rounded px-1.5 py-0.5 font-mono text-xs ring-1 ring-gray-200 dark:ring-gray-700"
                            >
                              {{ header }}
                            </code>
                          </div>

                          <details
                            class="text-xs"
                            :open="csvMode && file.required && !hasMainCsv"
                          >
                            <summary
                              class="text-primary cursor-pointer font-medium select-none"
                            >
                              What each header is for
                            </summary>

                            <dl
                              class="mt-2 grid grid-cols-[minmax(5rem,auto)_1fr] gap-x-3 gap-y-1.5"
                            >
                              <template
                                v-for="header in file.headers"
                                :key="header.names.join()"
                              >
                                <dt class="font-mono">
                                  {{ header.names.join(", ") }}
                                </dt>

                                <dd class="text-muted">{{ header.use }}</dd>
                              </template>
                            </dl>

                            <template v-if="file.optional?.length">
                              <p class="mt-3 font-medium">
                                Optional headers, read when they're there
                              </p>

                              <dl
                                class="mt-1.5 grid grid-cols-[minmax(5rem,auto)_1fr] gap-x-3 gap-y-1.5"
                              >
                                <template
                                  v-for="header in file.optional"
                                  :key="header.names.join()"
                                >
                                  <dt class="font-mono">
                                    {{ header.names.join(", ") }}
                                  </dt>

                                  <dd class="text-muted">{{ header.use }}</dd>
                                </template>
                              </dl>
                            </template>
                          </details>
                        </div>
                      </template>
                    </li>
                  </ul>

                  <!-- CSV files we don't know by name, so they can be removed -->
                  <ul
                    v-if="option.kind === 'csv' && otherCsvFiles.length"
                    class="mt-2 divide-y divide-gray-200 border-t border-gray-200 pt-2 dark:divide-gray-700 dark:border-gray-700"
                    aria-label="Other files added"
                  >
                    <li
                      v-for="file in otherCsvFiles"
                      :key="file.name"
                      class="flex items-center gap-2 py-2 first:pt-0 last:pb-0"
                    >
                      <UIcon
                        name="i-lucide-file"
                        class="text-muted size-4 shrink-0"
                        aria-hidden="true"
                      />

                      <span
                        class="min-w-0 flex-1 truncate font-mono text-xs"
                        :title="file.name"
                      >
                        {{ file.name }}
                      </span>

                      <UButton
                        size="xs"
                        color="neutral"
                        variant="ghost"
                        icon="i-lucide-x"
                        :disabled="loading"
                        :aria-label="`Remove ${file.name}`"
                        @click="removeFile(file.name)"
                      />
                    </li>
                  </ul>
                </div>
              </template>
            </div>

            <p
              v-if="expectations.fileRule && !sheetFiles.length"
              class="text-muted mt-1.5 text-xs"
            >
              {{ expectations.fileRule }}
            </p>
          </div>
        </section>
      </div>

      <div
        v-if="loading"
        class="text-muted flex items-center gap-2 text-sm"
        aria-live="polite"
      >
        <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
        Reading {{ sheetName }}…
      </div>
    </template>

    <!-- Files left out: of an EasyChair CSV export, or extra workbooks -->
    <UModal
      v-model:open="leftOutOpen"
      :title="
        leftOutNames.length === 1
          ? 'This file wasn\'t imported'
          : 'These files weren\'t imported'
      "
      :description="
        leftOutReason ??
        `Posters.science only accepts these CSV files from an EasyChair export: ${EASYCHAIR_CSV_FILES.slice(0, -1).join(', ')} and ${EASYCHAIR_CSV_FILES.at(-1)}.`
      "
      :ui="{ content: 'sm:max-w-md', footer: 'justify-end' }"
    >
      <template #body>
        <ul class="space-y-1">
          <li
            v-for="name in leftOutNames"
            :key="name"
            class="flex items-center gap-2"
          >
            <UIcon
              name="i-lucide-file-x"
              class="text-muted size-4 shrink-0"
              aria-hidden="true"
            />

            <span class="min-w-0 truncate font-mono text-xs" :title="name">
              {{ name }}
            </span>
          </li>
        </ul>
      </template>

      <template #footer="{ close }">
        <UButton color="primary" label="OK" @click="close" />
      </template>
    </UModal>

    <!-- Why the sheet was refused, and where; wider for the skipped-rows
         table, so its cells aren't cut off -->
    <UModal
      v-model:open="rejectionOpen"
      :title="rejectionTitle"
      :description="rejectionDescription"
      :ui="{
        content: rejectionSkipped.length ? 'sm:max-w-3xl' : 'sm:max-w-2xl',
        footer: 'justify-end',
        body:
          (rejectionIssues.length && !unrecognized) ||
          rejectionSkipped.length ||
          sendOffered ||
          sendError
            ? ''
            : 'hidden',
      }"
    >
      <template #body>
        <template v-if="rejectionIssues.length && !unrecognized">
          <ul class="divide-default divide-y text-sm">
            <li
              v-for="(issue, index) in shownIssues"
              :key="index"
              class="py-3 first:pt-0 last:pb-0"
            >
              <p
                v-if="issuePlace(issue)"
                class="text-highlighted flex items-center gap-1.5 font-semibold"
              >
                <UIcon
                  name="i-lucide-file-spreadsheet"
                  class="text-muted size-4 shrink-0"
                  aria-hidden="true"
                />
                {{ issuePlace(issue) }}
              </p>

              <p class="mt-1 break-words">{{ issue.message }}</p>

              <div
                v-if="issue.missing.length"
                class="mt-2 flex flex-wrap items-center gap-1.5"
              >
                <span class="text-muted text-xs font-medium">
                  Missing headers:
                </span>

                <code
                  v-for="column in issue.missing"
                  :key="column"
                  class="rounded bg-red-50 px-1.5 py-0.5 font-mono text-sm text-red-700 ring-1 ring-red-200 dark:bg-red-950/30 dark:text-red-300 dark:ring-red-900"
                >
                  {{ column }}
                </code>
              </div>
            </li>
          </ul>

          <UButton
            v-if="rejectionIssues.length > ISSUES_SHOWN && !showAllIssues"
            variant="link"
            color="neutral"
            size="sm"
            class="mt-1 px-0"
            :label="`Show ${rejectionIssues.length - ISSUES_SHOWN} more`"
            @click="showAllIssues = true"
          />
        </template>

        <!-- Every row was skipped: which rows, and the value that left each out -->
        <template v-if="rejectionSkipped.length">
          <p class="text-muted mt-4 text-sm">
            {{ rejectionDecisionColumn }} shows whether the conference accepted
            each submission. Rows it marks rejected or withdrawn are never
            imported, and neither are deleted submissions or talks.
            {{
              rejectionSkipped.length >= SKIPPED_ROWS_LISTED
                ? `The first ${SKIPPED_ROWS_LISTED} rows:`
                : "Each row and why:"
            }}
          </p>

          <BulkPosterSkippedRows :rows="rejectionSkipped" class="mt-2" />
        </template>

        <!-- A file straight from the platform that still fails is ours to
             fix; a worksheet we don't know asks us to support its platform. -->
        <section
          v-if="sendOffered"
          class="border-default bg-elevated/40 rounded-lg border p-4 text-sm"
          :class="rejectionIssues.length && !unrecognized ? 'mt-5' : ''"
          aria-labelledby="send-worksheet-heading"
        >
          <h3
            id="send-worksheet-heading"
            class="text-highlighted flex items-center gap-2 font-medium"
          >
            <UIcon
              name="i-lucide-send"
              class="text-muted size-4 shrink-0"
              aria-hidden="true"
            />
            {{
              unrecognized
                ? "From another conference platform?"
                : `Exported it straight from ${platformLabel}?`
            }}
          </h3>

          <p class="text-muted mt-1">
            {{
              unrecognized
                ? "Send it to us and we'll look into supporting your platform."
                : sendPanelOpen
                  ? "If it still won't import, send it to us and we'll look into it."
                  : "If it still won't import, send it to us and we'll look into it. Your batch waits on this step until we email you, within 7 days."
            }}
          </p>

          <form
            v-if="sendPanelOpen"
            class="mt-4 space-y-3"
            @submit.prevent="sendToTeam"
          >
            <UFormField
              v-if="unrecognized"
              label="Conference platform"
              required
            >
              <UInput
                v-model="requestPlatformName"
                placeholder="e.g. Oxford Abstracts, ConfTool"
                :maxlength="100"
                required
                class="w-full"
              />
            </UFormField>

            <WorksheetContactEmail v-model:email="contactEmail" />

            <SubmissionHoldNotice
              v-model:acknowledged="holdAcknowledged"
              description="Sending your worksheet locks this batch on this step until we've looked into it and emailed you, within 7 days."
            />

            <div class="flex justify-end">
              <UButton
                type="submit"
                color="neutral"
                variant="outline"
                icon="i-lucide-send"
                label="Send it to us"
                :loading="sendingToTeam"
                :disabled="!canSendToTeam"
              />
            </div>
          </form>

          <UButton
            v-else
            color="neutral"
            variant="outline"
            icon="i-lucide-send"
            label="Send it to us"
            class="mt-3"
            @click="sendPanelOpen = true"
          />
        </section>

        <p v-if="sendError" class="text-error mt-2 text-sm" role="alert">
          {{ sendError }}
        </p>
      </template>

      <template #footer="{ close }">
        <div class="flex w-full flex-wrap justify-end gap-2 sm:flex-nowrap">
          <UButton
            color="neutral"
            variant="outline"
            label="Continue without a worksheet"
            @click="continueWithoutSheet"
          />

          <UButton
            v-if="suggestedPlatform"
            color="primary"
            :label="`Switch to ${suggestedLabel}`"
            @click="switchPlatform"
          />

          <UButton
            v-else
            color="primary"
            label="Choose another file"
            @click="close"
          />
        </div>
      </template>
    </UModal>
  </details>
</template>
