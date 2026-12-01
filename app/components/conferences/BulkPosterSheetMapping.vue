<script setup lang="ts">
import type {
  PendingPosterSheet,
  PosterSheetIssue,
  PosterSheetMappingResult,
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
import {
  EASYCHAIR_CSV_FILES,
  PLATFORM_EXPECTATIONS,
  SHEET_ACCEPT,
  worksheetPlatform,
  type SheetPlatform,
} from "~/utils/sheetFormats";
import WorksheetContactEmail from "~/components/conferences/WorksheetContactEmail.vue";

const props = defineProps<{
  bulkJobId: string | null;
  posterFileNames: string[];
  postersUploading?: boolean;
}>();
const emit = defineEmits<{ supported: [] }>();

type WorksheetState =
  | "empty"
  | "reading"
  | "recognized"
  | "unrecognized"
  | "close"
  | "unavailable";
const storedSheet = ref<PendingPosterSheet | null>(
  readPendingPosterSheet(props.bulkJobId),
);
const confirmedName = ref<string | null>(
  storedSheet.value?.sheetFileName ?? null,
);
const state = ref<WorksheetState>(confirmedName.value ? "recognized" : "empty");
const platform = ref<SheetPlatform | null>(
  worksheetPlatform(storedSheet.value?.template.id),
);
const requestedPlatform = ref<SheetPlatform | undefined>();
const platformLabel = computed(() =>
  platform.value
    ? PLATFORM_EXPECTATIONS[platform.value].label
    : "your conference platform",
);
const sheetFiles = ref<File[]>([]);
const sheetName = computed(() =>
  sheetFiles.value.map((file) => file.name).join(" + "),
);
const result = ref<PosterSheetMappingResult | null>(null);
const loading = ref(false);
const sectionOpen = ref(true);
const uploadRef = ref<{ clearFiles: () => void } | null>(null);
const rejectionHint = ref<string | null>(null);
const rejectionIssues = ref<PosterSheetIssue[]>([]);
const suggestedPlatform = ref<SheetPlatform | null>(null);
const sendOffered = ref(false);
const sendPanelOpen = ref(false);
const choosePlatformOpen = ref(false);
const chosenPlatform = ref<SheetPlatform>("easychair");
const excelInstead = ref(false);
const ISSUES_SHOWN = 5;
const COLUMNS_SHOWN = 8;
const shownIssues = computed(() =>
  rejectionIssues.value.slice(0, ISSUES_SHOWN),
);
const foundColumns = computed(() => [
  ...new Set([
    ...(result.value?.mapping.map((column) => column.column) ?? []),
    ...rejectionIssues.value.flatMap((issue) => issue.found),
  ]),
]);
const isCsv = (file: File) => /\.(csv|tsv)$/i.test(file.name);
const isExcel = (file: File) => /\.(xlsx|xlsm|xls)$/i.test(file.name);
// CSV names identify a partial EasyChair export before any platform is chosen.
const csvMode = computed(
  () =>
    sheetFiles.value.length > 0 &&
    sheetFiles.value.every(isCsv) &&
    sheetFiles.value.some((file) =>
      EASYCHAIR_CSV_FILES.some(
        (expected) => expected.name === file.name.toLowerCase(),
      ),
    ),
);
const csvAdded = computed(
  () => new Set(sheetFiles.value.map((file) => file.name.toLowerCase())),
);
const hasMainCsv = computed(() => csvAdded.value.has("submission.csv"));
const missingMainCsv = computed(() => csvMode.value && !hasMainCsv.value);
const visible = computed(
  () =>
    state.value !== "empty" ||
    !!confirmedName.value ||
    !!heldAt.value ||
    sendPanelOpen.value ||
    holdReleased.value,
);
const problemTitle = computed(() =>
  state.value === "unavailable"
    ? "We couldn't read this worksheet right now"
    : missingMainCsv.value
      ? "This looks like EasyChair's CSV export, but submission.csv is missing"
      : state.value === "close"
        ? "This worksheet is a close match, but needs a few changes"
        : "We don't recognize this worksheet",
);
const heldTitle = computed(() =>
  heldReason.value === "unsupported_platform"
    ? `We have your ${heldPlatform.value || "platform's"} worksheets`
    : "We're looking into issues with your worksheet",
);
const stateLabel = computed(() => {
  if (heldAt.value) return "Waiting for our reply";
  if (loading.value) return "Reading";
  if (state.value === "recognized") return platformLabel.value;
  if (state.value === "close")
    return missingMainCsv.value ? "EasyChair CSV" : "Close match";
  if (state.value === "unavailable") return "Couldn't read";
  if (state.value === "unrecognized") return "Not recognized";

  return "Send it to us";
});
const summary = computed<{ tone: "neutral" | "warning"; text: string }>(() => {
  if (heldAt.value)
    return { tone: "warning", text: "worksheet sent, waiting for our reply" };
  if (state.value === "recognized")
    return {
      tone: "neutral",
      text: `worksheet fills in ${linkedCount.value} of them`,
    };
  if (state.value === "close")
    return {
      tone: "warning",
      text: missingMainCsv.value
        ? "worksheet needs submission.csv, continuing without it"
        : "worksheet needs changes, continuing without it",
    };
  if (state.value === "unrecognized")
    return {
      tone: "warning",
      text: "worksheet not recognized, continuing without it",
    };
  if (state.value === "unavailable")
    return {
      tone: "warning",
      text: "worksheet couldn't be read, continuing without it",
    };

  return { tone: "neutral", text: loading.value ? "reading worksheet" : "" };
});

// Save and Continue waits for mapping, queued storage writes and initial loading.
const operations = new Set<Promise<unknown>>();
function track<T>(operation: Promise<T>): Promise<T> {
  operations.add(operation);
  void operation.then(
    () => operations.delete(operation),
    () => operations.delete(operation),
  );

  return operation;
}
let mapRequest = 0;
let initialLoad: Promise<unknown> = Promise.resolve();
let recheckTimer: ReturnType<typeof setTimeout> | undefined;
let checkedNamesKey: string | null = null;
function cancelRecheck() {
  clearTimeout(recheckTimer);
  recheckTimer = undefined;
}
function clearStoredSheet() {
  storedSheet.value = null;
  confirmedName.value = null;

  return props.bulkJobId
    ? track(clearPendingPosterSheet(props.bulkJobId))
    : Promise.resolve();
}
async function settle() {
  cancelRecheck();
  while (operations.size) await Promise.all([...operations]);
  if (
    state.value === "recognized" &&
    sheetFiles.value.length &&
    checkedNamesKey !== posterNamesKey.value
  ) {
    await readSheet(true);
  }
  while (operations.size) await Promise.all([...operations]);
}
function holdMessage(): string | null {
  if (!heldAt.value) return null;

  return heldReason.value === "unsupported_platform"
    ? "We have your worksheets and will email you within 7 days. You can continue once we've emailed you."
    : "We're looking into issues with your worksheet. You can continue once we've emailed you.";
}
function rowLabel(issue: PosterSheetIssue) {
  if (!issue.row) return null;

  return issue.found.length || issue.missing.length
    ? "Header row"
    : `Row ${issue.row}`;
}
function issuePlace(issue: PosterSheetIssue) {
  return [
    issue.file,
    issue.sheet ? `${issue.sheet} sheet` : null,
    rowLabel(issue),
  ]
    .filter(Boolean)
    .join(" · ");
}
const sendingToTeam = ref(false);
const sendError = ref<string | null>(null);
const heldAt = ref<string | null>(null);
const heldReason = ref<WorksheetHoldReason | null>(null);
const heldPlatform = ref<string | null>(null);
const holdReleased = ref(false);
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
  await track(loadHold());
  holdTimer = setInterval(() => {
    if (heldAt.value) void loadHold();
  }, 60_000);
});
onBeforeUnmount(() => {
  if (holdTimer) clearInterval(holdTimer);
});

const { user: sessionUser } = useUserSession();
const contactEmail = ref(sessionUser.value?.emailAddress ?? "");
const contactConfirmed = ref(false);
const contactReady = computed(
  () =>
    contactConfirmed.value &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.value.trim()),
);

const otherPlatformName = ref("");
const REQUEST_DETAIL_MAX_LENGTH = 250;
const worksheetDetails = ref("");
const supportReason = ref("");
const requestDetailsReady = computed(
  () =>
    !!worksheetDetails.value.trim() &&
    worksheetDetails.value.trim().length <= REQUEST_DETAIL_MAX_LENGTH &&
    !!supportReason.value.trim() &&
    supportReason.value.trim().length <= REQUEST_DETAIL_MAX_LENGTH,
);
const otherFiles = ref<File[]>([]);
const otherUploadRef = ref<{ clearFiles: () => void } | null>(null);
const tooManyOtherFiles = computed(
  () => otherFiles.value.length > MAX_CONFERENCE_WORKSHEET_FILES,
);

function rejectionIssuesForTeam() {
  return rejectionIssues.value.map((issue) =>
    [[issue.file, rowLabel(issue)].filter(Boolean).join(" · "), issue.message]
      .filter(Boolean)
      .join(": "),
  );
}

function addRequestFiles(files: File[]) {
  if (!files.length) return;
  const incomingNames = new Set(files.map((file) => file.name.toLowerCase()));
  otherFiles.value = [
    ...otherFiles.value.filter(
      (file) => !incomingNames.has(file.name.toLowerCase()),
    ),
    ...files,
  ];
  otherUploadRef.value?.clearFiles();
}

function sendWorksheetForReview() {
  if (
    !otherPlatformName.value.trim() ||
    tooManyOtherFiles.value ||
    !requestDetailsReady.value
  )
    return;
  // Keep each labelled answer within the existing request's 300-character line limit.
  const context = [
    `Worksheet details: ${worksheetDetails.value.trim()}`,
    `Reason for support: ${supportReason.value.trim()}`,
  ];
  const problems = rejectionIssues.value.length
    ? rejectionIssuesForTeam()
    : [rejectionHint.value ?? ""].filter(Boolean);

  return sendWorksheets({
    platform: otherPlatformName.value.trim(),
    files: otherFiles.value,
    problems: [...context, ...problems].slice(0, 10),
    source:
      platform.value && state.value === "unrecognized"
        ? undefined
        : "other_platform",
  });
}

function sendWorksheets(request: Parameters<typeof sendWorksheetRequest>[0]) {
  return track(sendWorksheetRequest(request));
}

async function sendWorksheetRequest(request: {
  platform: string;
  files: File[];
  problems: string[];
  source?: "other_platform";
}) {
  if (
    !props.bulkJobId ||
    !request.files.length ||
    !requestDetailsReady.value ||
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
    await removeSheet();
    sendPanelOpen.value = false;
    sectionOpen.value = true;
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
        : "We couldn't send your worksheet. Try again later.";
  } finally {
    sendingToTeam.value = false;
  }
}

/** Posters in the sheet: rows linked to a file plus rows to match by title. */
const sheetRowCount = computed(
  () =>
    (result.value?.pairs?.length ?? storedSheet.value?.pairs?.length ?? 0) +
    (result.value?.match_rows.length ??
      storedSheet.value?.matchRows?.length ??
      0),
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

  return props.posterFileNames.filter(
    (name) => !linked.has(name.toLowerCase()),
  );
});

/**
 * Rows that can't get a poster: every uploaded poster is already linked, so
 * the unmatched rows have nothing left to title-match. Null if not certain.
 */
const rowsWithoutPoster = computed(() => {
  const mapped = result.value;
  if (!mapped?.match_rows?.length || !props.posterFileNames.length) {
    return null;
  }
  const linked = new Set(
    (mapped.pairs ?? []).map((pair) => pair.file_name.toLowerCase()),
  );
  const allLinked = props.posterFileNames.every((name) =>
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

    return `We couldn't find ${posters(missing.length)} in your worksheet. ${one ? "Its" : "Their"} details will be extracted from the ${one ? "poster" : "posters"}.`;
  }

  const leftover = rowsWithoutPoster.value;
  if (leftover?.length) {
    const one = leftover.length === 1;

    return `We couldn't find a poster for ${one ? "1 row" : `${leftover.length} rows`} in your worksheet, so ${one ? "it" : "they"} won't be used. If you meant to include ${one ? "that poster" : "those posters"}, add ${one ? "it" : "them"} above.`;
  }

  const uploaded = props.posterFileNames.length;
  const inSheet = sheetRowCount.value;
  if (!uploaded || !inSheet || uploaded === inSheet) return null;

  return `Your worksheet has ${inSheet} ${inSheet === 1 ? "row" : "rows"} for ${posters(uploaded)}. We'll match them by title once the posters are read, and any poster without a row keeps the details read from it.`;
});

onMounted(() => {
  const revision = mapRequest;
  initialLoad = track(
    (async () => {
      const pending = await loadPendingPosterSheet(props.bulkJobId);
      if (revision !== mapRequest || sheetFiles.value.length) return;
      if (pending && !worksheetPlatform(pending.template.id)) {
        await clearStoredSheet();
        state.value = "empty";

        return;
      }
      storedSheet.value = pending;
      confirmedName.value = pending?.sheetFileName ?? null;
      platform.value = worksheetPlatform(pending?.template.id);
      state.value = pending ? "recognized" : "empty";
    })(),
  );
});

async function useSheet() {
  const mapped = result.value;
  if (
    !props.bulkJobId ||
    !mapped?.ok ||
    !platform.value ||
    !sheetFiles.value.length
  )
    return;
  const pending: PendingPosterSheet = {
    sheetFileName: sheetName.value,
    confirmedAt: new Date().toISOString(),
    template: mapped.template,
    sheets: mapped.sheets,
    matchRows: mapped.match_rows,
    pairs: mapped.pairs ?? [],
    hints: mapped.hints,
    titleMatches: {},
    browserFileNames: [...props.posterFileNames],
  };
  storedSheet.value = pending;
  confirmedName.value = pending.sheetFileName;
  await writePendingPosterSheet(props.bulkJobId, pending);
}

function readSheet(recheck = false): Promise<void> {
  const request = ++mapRequest;

  return track(
    initialLoad.then(() =>
      request === mapRequest ? mapSheet(recheck, request) : undefined,
    ),
  );
}
async function mapSheet(recheck: boolean, request: number) {
  if (!props.bulkJobId || !sheetFiles.value.length || heldAt.value) return;
  cancelRecheck();
  const namesKey = posterNamesKey.value;
  const previousState = state.value;
  loading.value = true;
  if (!recheck) {
    state.value = "reading";
    rejectionHint.value = null;
    rejectionIssues.value = [];
    suggestedPlatform.value = null;
    sendOffered.value = false;
    sendPanelOpen.value = false;
    result.value = null;
    await clearStoredSheet();
  }
  if (request !== mapRequest) return;
  try {
    const form = new FormData();
    for (const file of sheetFiles.value) form.append("sheet", file, file.name);
    form.append("file_names", JSON.stringify(props.posterFileNames));
    if (requestedPlatform.value) form.append("format", requestedPlatform.value);
    const data = await $fetch<PosterSheetMappingResult>(
      `/api/bulk-poster-submissions/${props.bulkJobId}/poster-sheet`,
      { method: "POST", body: form },
    );
    if (request !== mapRequest) return;
    const problems = data.warnings.filter(
      (warning) => warning.severity === "error",
    );
    const detected = worksheetPlatform(data.template.id);
    // TODO: Use API template scores to identify close matches before platform selection.
    if (
      !data.ok ||
      problems.length ||
      (!detected && !requestedPlatform.value)
    ) {
      if (recheck) return;
      result.value = data;
      state.value = "unrecognized";
      // TODO: Offer a column-mapping editor for exports without a supported template.
      rejectionHint.value = problems[0]?.message ?? null;
      sendOffered.value = true;
      sectionOpen.value = true;

      return;
    }
    result.value = data;
    platform.value = detected ?? requestedPlatform.value ?? null;
    state.value = "recognized";
    checkedNamesKey = namesKey;
    await useSheet();
  } catch (error) {
    if (request !== mapRequest || recheck) return;
    const failure = error as {
      statusCode?: number;
      status?: number;
      data?: {
        statusCode?: number;
        statusMessage?: string;
        data?: {
          code?: string;
          detectedFormat?: string;
          issues?: PosterSheetIssue[];
        };
      };
    };
    const status =
      failure.statusCode ?? failure.status ?? failure.data?.statusCode;
    const unavailable = !status || status >= 500;
    const details = failure.data?.data;
    state.value = unavailable
      ? "unavailable"
      : requestedPlatform.value &&
          status === 422 &&
          details?.code === "format_mismatch"
        ? "close"
        : "unrecognized";
    rejectionHint.value = unavailable
      ? "We couldn't read this worksheet right now. Try again in a moment."
      : (failure.data?.statusMessage ?? "We couldn't use this worksheet.");
    rejectionIssues.value = details?.issues ?? [];
    const detected = worksheetPlatform(details?.detectedFormat);
    suggestedPlatform.value =
      detected && detected !== requestedPlatform.value ? detected : null;
    sendOffered.value =
      state.value === "unrecognized" &&
      status === 422 &&
      !(
        rejectionIssues.value.length &&
        rejectionIssues.value.every((issue) => issue.fixable)
      );
    sectionOpen.value = true;
  } finally {
    if (request === mapRequest) {
      loading.value = false;
      if (recheck && state.value === "reading") state.value = previousState;
    }
  }
}

function addSheets(dropped: File[]): Promise<void> {
  if (!dropped.length || heldAt.value) return Promise.resolve();
  worksheetDetails.value = "";
  supportReason.value = "";
  uploadRef.value?.clearFiles();
  cancelRecheck();
  mapRequest++;
  loading.value = false;
  requestedPlatform.value = undefined;
  platform.value = null;
  excelInstead.value = false;
  rejectionHint.value = null;
  rejectionIssues.value = [];
  suggestedPlatform.value = null;
  choosePlatformOpen.value = false;
  sendPanelOpen.value = false;
  sendOffered.value = false;
  sectionOpen.value = true;
  result.value = null;
  const addingCsv =
    sheetFiles.value.length > 0 &&
    sheetFiles.value.every(isCsv) &&
    dropped.every(isCsv);
  const files = addingCsv
    ? [
        ...sheetFiles.value.filter(
          (file) =>
            !dropped.some(
              (next) => next.name.toLowerCase() === file.name.toLowerCase(),
            ),
        ),
        ...dropped,
      ]
    : dropped;
  if (files.some(isExcel) && files.some(isCsv)) {
    sheetFiles.value = files;
    state.value = "unrecognized";
    rejectionHint.value =
      "Add either the Excel workbook or the CSV files, not both.";

    return track(
      initialLoad.then(() => clearStoredSheet()).then(() => undefined),
    );
  }
  // TODO: Offer a worksheet picker when several unrelated spreadsheets are added.
  sheetFiles.value = files.every(isCsv) ? files : files.slice(-1);
  if (missingMainCsv.value) {
    state.value = "close";

    return track(
      initialLoad.then(() => clearStoredSheet()).then(() => undefined),
    );
  }

  return readSheet();
}
function choosePlatform(target: SheetPlatform = chosenPlatform.value) {
  if (!sheetFiles.value.length) return;
  requestedPlatform.value = target;
  platform.value = target;
  choosePlatformOpen.value = false;

  return readSheet();
}
function openSendForm() {
  if (heldAt.value) return;
  sectionOpen.value = true;
  sendPanelOpen.value = true;
  otherFiles.value = [...sheetFiles.value];
  otherPlatformName.value = platform.value ? platformLabel.value : "";
  sendError.value = null;
}
function continueWithoutSheet() {
  return removeSheet();
}
function removeSheet() {
  cancelRecheck();
  mapRequest++;
  loading.value = false;
  sheetFiles.value = [];
  result.value = null;
  state.value = "empty";
  platform.value = null;
  requestedPlatform.value = undefined;
  rejectionIssues.value = [];
  rejectionHint.value = null;
  sendPanelOpen.value = false;
  worksheetDetails.value = "";
  supportReason.value = "";
  choosePlatformOpen.value = false;
  excelInstead.value = false;
  uploadRef.value?.clearFiles();

  return track(initialLoad.then(() => clearStoredSheet()));
}

const linkedCount = computed(
  () =>
    new Set(
      (result.value?.pairs ?? storedSheet.value?.pairs ?? [])
        .map((pair) => pair.file_name.toLowerCase())
        .filter((name) =>
          props.posterFileNames.some((file) => file.toLowerCase() === name),
        ),
    ).size,
);
const noRowCount = computed(
  () =>
    result.value?.unmatched_files.length ??
    Math.max(0, props.posterFileNames.length - linkedCount.value),
);
const posterNamesKey = computed(() =>
  props.posterFileNames
    .map((name) => name.toLowerCase())
    .sort()
    .join("\n"),
);
watch([posterNamesKey, () => props.postersUploading], ([key, uploading]) => {
  cancelRecheck();
  if (
    uploading ||
    key === checkedNamesKey ||
    state.value !== "recognized" ||
    !sheetFiles.value.length
  )
    return;
  recheckTimer = setTimeout(() => {
    recheckTimer = undefined;
    void readSheet(true);
  }, 1000);
});
onBeforeUnmount(() => {
  cancelRecheck();
  mapRequest++;
});
defineExpose({ addSheets, settle, holdMessage, summary, openSendForm });
</script>

<template>
  <UCollapsible v-if="visible" v-model:open="sectionOpen" class="min-w-0">
    <button
      type="button"
      class="flex w-full items-center gap-3 p-4 text-left sm:px-5"
    >
      <UIcon
        :name="
          state === 'recognized' && !heldAt
            ? 'i-lucide-circle-check'
            : 'i-lucide-file-spreadsheet'
        "
        class="size-5 shrink-0"
        :class="
          state === 'recognized' && !heldAt ? 'text-success' : 'text-warning'
        "
      />

      <span class="min-w-0 flex-1">
        <span class="flex flex-wrap items-center gap-2 text-sm font-semibold">
          Worksheet
          <UBadge color="neutral" variant="subtle" size="sm" label="Optional" />

          <UBadge
            :color="state === 'recognized' && !heldAt ? 'success' : 'warning'"
            variant="subtle"
            size="sm"
            :label="stateLabel"
          />

          <UBadge
            v-if="missingMainCsv"
            color="warning"
            variant="subtle"
            size="sm"
            label="Needs a file"
          />
        </span>

        <span
          class="text-muted mt-1 block truncate text-sm"
          :title="sheetName || confirmedName || ''"
          >{{
            sheetName ||
            confirmedName ||
            heldPlatform ||
            "Your conference export"
          }}</span
        >
      </span>

      <span class="text-muted flex shrink-0 items-center gap-1 text-xs"
        >{{ sectionOpen ? "Hide" : "Show"
        }}<UIcon
          :name="sectionOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
          class="size-4"
      /></span>
    </button>

    <template #content>
      <div class="space-y-4 px-4 pb-5 sm:px-5">
        <UAlert
          v-if="heldAt"
          color="warning"
          variant="subtle"
          icon="i-lucide-clock"
          :title="heldTitle"
          :description="`${holdMessage()}${heldUntil ? ` We expect to reply by ${heldUntil}.` : ''}`"
        >
          <template #actions
            ><UButton
              variant="link"
              size="sm"
              label="Supported worksheets"
              @click="emit('supported')"
          /></template>
        </UAlert>

        <template v-else>
          <UAlert
            v-if="holdReleased"
            color="info"
            variant="subtle"
            title="You can continue"
            :description="
              releasedReason === 'unsupported_platform'
                ? 'We have emailed you about your platform. Add the worksheet we sent you, or continue without one.'
                : 'We have emailed you about your worksheet. Add it again, or continue without one.'
            "
          >
            <template #actions
              ><UButton
                variant="link"
                size="sm"
                label="Supported worksheets"
                @click="emit('supported')"
            /></template>
          </UAlert>

          <div
            v-if="loading"
            class="text-muted flex items-center gap-2 text-sm"
            aria-live="polite"
            aria-busy="true"
          >
            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
            Reading {{ sheetName }}…
            <UButton
              color="neutral"
              variant="ghost"
              size="sm"
              label="Remove"
              @click="removeSheet"
            />
          </div>

          <template v-if="state === 'recognized'">
            <div
              class="border-default grid items-start gap-4 rounded-lg border p-4 sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <div class="min-w-0 space-y-2">
                <p class="flex items-center gap-2 text-sm font-medium">
                  <UIcon
                    name="i-lucide-file-spreadsheet"
                    class="text-success size-5 shrink-0"
                  />

                  <span class="break-all">{{ confirmedName }}</span>
                </p>

                <p class="text-muted text-xs">
                  Fills in titles, authors, abstracts and keywords for the
                  posters it links to.
                </p>

                <p class="text-muted text-xs">
                  {{ platform ? PLATFORM_EXPECTATIONS[platform].links : "" }}
                  Posters with no row keep the details read from the poster.
                </p>

                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  label="Remove"
                  icon="i-lucide-trash-2"
                  @click="removeSheet"
                />
              </div>

              <dl class="grid grid-cols-3 gap-2 text-center text-xs">
                <div class="bg-elevated/50 rounded-md p-3">
                  <dt class="text-muted">Rows</dt>

                  <dd class="text-lg font-semibold tabular-nums">
                    {{ sheetRowCount }}
                  </dd>
                </div>

                <div class="bg-success/10 rounded-md p-3">
                  <dt class="text-success">Linked</dt>

                  <dd class="text-lg font-semibold tabular-nums">
                    {{ linkedCount }}
                  </dd>
                </div>

                <div class="bg-warning/10 rounded-md p-3">
                  <dt class="text-warning">No row</dt>

                  <dd class="text-lg font-semibold tabular-nums">
                    {{ noRowCount }}
                  </dd>
                </div>
              </dl>
            </div>

            <div v-if="posterCountNote" class="text-muted space-y-2 text-xs">
              <p>{{ posterCountNote }}</p>

              <ul
                v-if="postersWithoutRow?.length"
                class="border-default max-h-32 overflow-y-auto rounded-md border"
                aria-label="Posters not in your worksheet"
              >
                <li
                  v-for="name in postersWithoutRow"
                  :key="name"
                  class="truncate px-3 py-1"
                  :title="name"
                >
                  {{ name }}
                </li>
              </ul>

              <ul
                v-if="rowsWithoutPoster?.length"
                class="border-default max-h-32 overflow-y-auto rounded-md border"
                aria-label="Worksheet rows without a poster"
              >
                <li
                  v-for="row in rowsWithoutPoster"
                  :key="row.row_key"
                  class="truncate px-3 py-1"
                  :title="sheetRowLabel(row)"
                >
                  {{ sheetRowLabel(row) }}
                </li>
              </ul>
            </div>
          </template>

          <template
            v-if="['unrecognized', 'close', 'unavailable'].includes(state)"
          >
            <UAlert
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              :title="problemTitle"
            >
              <template #description>
                <div class="space-y-3 text-sm [overflow-wrap:anywhere]">
                  <p v-if="missingMainCsv">
                    {{ sheetName }} come from EasyChair's CSV export.
                    submission.csv holds the titles and abstracts, so we need it
                    to fill in your posters.
                  </p>

                  <p v-else-if="state === 'unrecognized'">
                    {{ sheetName }} doesn't match the EasyChair or Curious
                    formats, so we can't fill in poster details from it yet.
                    Your posters are not affected.
                  </p>

                  <p v-if="rejectionHint">{{ rejectionHint }}</p>

                  <div
                    v-if="foundColumns.length"
                    class="flex flex-wrap items-center gap-1"
                  >
                    <span class="mr-1">Columns we found:</span>

                    <UBadge
                      v-for="column in foundColumns.slice(0, COLUMNS_SHOWN)"
                      :key="column"
                      color="warning"
                      variant="subtle"
                      size="sm"
                      class="font-mono"
                      >{{ column }}</UBadge
                    >

                    <span v-if="foundColumns.length > COLUMNS_SHOWN"
                      >+{{ foundColumns.length - COLUMNS_SHOWN }} more</span
                    >
                  </div>

                  <UButton
                    variant="link"
                    size="sm"
                    class="px-0"
                    label="See supported worksheets and what they need"
                    @click="emit('supported')"
                  />
                </div>
              </template>

              <template #actions
                ><UButton
                  color="neutral"
                  variant="outline"
                  size="sm"
                  label="Remove"
                  icon="i-lucide-trash-2"
                  @click="removeSheet"
              /></template>
            </UAlert>

            <ul
              v-if="shownIssues.length"
              class="divide-default divide-y text-sm"
            >
              <li
                v-for="(issue, index) in shownIssues"
                :key="index"
                class="space-y-1 py-2 break-words"
              >
                <p>
                  <span v-if="issuePlace(issue)" class="text-muted font-medium"
                    >{{ issuePlace(issue) }}: </span
                  >{{ issue.message }}
                </p>

                <p
                  v-if="issue.missing.length"
                  class="text-warning font-mono text-xs"
                >
                  Missing: {{ issue.missing.join(", ") }}
                </p>

                <p
                  v-if="issue.found.length"
                  class="text-muted font-mono text-xs"
                >
                  Found: {{ issue.found.join(", ") }}
                </p>
              </li>
            </ul>

            <p
              v-if="rejectionIssues.length > ISSUES_SHOWN"
              class="text-muted text-xs"
            >
              {{ rejectionIssues.length - ISSUES_SHOWN }} more issues. Check the
              supported worksheet columns and add the corrected export.
            </p>

            <UButton
              v-if="state === 'unavailable'"
              label="Try again"
              color="neutral"
              variant="outline"
              @click="readSheet()"
            />

            <UButton
              v-if="suggestedPlatform"
              :label="`Use as ${PLATFORM_EXPECTATIONS[suggestedPlatform].label}`"
              @click="choosePlatform(suggestedPlatform!)"
            />
          </template>

          <div v-if="state === 'unrecognized'" class="space-y-3">
            <h4 class="text-sm font-semibold">What would you like to do?</h4>

            <div class="grid gap-3 md:grid-cols-3">
              <div
                class="border-default flex flex-col items-start gap-2 rounded-lg border p-4"
              >
                <h5 class="text-sm font-semibold">
                  It's from EasyChair or Curious
                </h5>

                <p class="text-muted flex-1 text-xs">
                  Pick the platform and we list exactly which columns or files
                  are missing, so you can fix the export.
                </p>

                <UButton
                  label="Choose platform"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  @click="choosePlatformOpen = true"
                />
              </div>

              <div
                v-if="sendOffered"
                class="border-default flex flex-col items-start gap-2 rounded-lg border p-4"
              >
                <h5 class="text-sm font-semibold">Send it to us</h5>

                <p class="text-muted flex-1 text-xs">
                  Send us the export, a few details and why you need it
                  supported. We reply within 7 days, and this batch waits until
                  then.
                </p>

                <UButton
                  label="Send it to us"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  @click="openSendForm"
                />
              </div>

              <div
                class="border-default flex flex-col items-start gap-2 rounded-lg border p-4"
              >
                <h5 class="text-sm font-semibold">Continue without it</h5>

                <p class="text-muted flex-1 text-xs">
                  Titles, authors and abstracts are read from the posters
                  instead. Nothing else changes.
                </p>

                <UButton
                  label="Remove worksheet"
                  color="neutral"
                  variant="outline"
                  size="sm"
                  @click="continueWithoutSheet"
                />
              </div>
            </div>

            <p class="text-muted text-xs">
              Not sure which one you have?
              <UButton
                variant="link"
                size="xs"
                class="px-0"
                label="See supported worksheets and what they need"
                @click="emit('supported')"
              />
            </p>
          </div>

          <div
            v-if="choosePlatformOpen"
            class="border-default flex flex-wrap items-end gap-2 rounded-lg border p-3"
          >
            <UFormField label="Conference platform"
              ><USelect
                v-model="chosenPlatform"
                :items="[
                  { label: 'EasyChair', value: 'easychair' },
                  { label: 'Curious', value: 'curious' },
                ]"
                class="w-44"
            /></UFormField>

            <UButton
              label="Read worksheet"
              :loading="loading"
              @click="choosePlatform()"
            />
          </div>

          <section
            v-if="missingMainCsv"
            class="border-default space-y-3 rounded-lg border p-4"
            aria-label="EasyChair CSV export"
          >
            <h4 class="text-sm font-semibold">EasyChair CSV export</h4>

            <ul class="divide-default divide-y">
              <li
                v-for="file in EASYCHAIR_CSV_FILES"
                :key="file.name"
                class="space-y-2 py-3 first:pt-0"
              >
                <div class="flex flex-wrap items-center gap-2 text-xs">
                  <UIcon
                    :name="
                      csvAdded.has(file.name)
                        ? 'i-lucide-circle-check'
                        : 'i-lucide-circle'
                    "
                    class="size-4"
                    :class="
                      csvAdded.has(file.name) ? 'text-success' : 'text-muted'
                    "
                  />

                  <span class="min-w-0 flex-1 font-mono break-all">{{
                    file.name
                  }}</span>

                  <span class="text-muted">{{
                    file.required ? "Required" : "Optional"
                  }}</span>

                  <UBadge
                    :color="
                      csvAdded.has(file.name)
                        ? 'success'
                        : file.required
                          ? 'warning'
                          : 'neutral'
                    "
                    variant="subtle"
                    size="sm"
                    >{{
                      csvAdded.has(file.name)
                        ? "Added"
                        : file.required
                          ? "Missing"
                          : "Not added"
                    }}</UBadge
                  >
                </div>

                <div class="flex flex-wrap items-center gap-1 text-xs">
                  <span class="text-muted">Has the columns</span>

                  <UBadge
                    v-for="column in file.columns"
                    :key="column"
                    color="neutral"
                    variant="subtle"
                    size="sm"
                    class="font-mono"
                    >{{ column }}</UBadge
                  >
                </div>
              </li>
            </ul>

            <p class="text-muted text-xs">
              Or use the Excel workbook instead: one file with everything.
            </p>

            <UButton
              color="neutral"
              variant="outline"
              size="sm"
              label="Use the Excel workbook instead"
              @click="excelInstead = true"
            />

            <UButton
              color="neutral"
              variant="link"
              size="sm"
              label="Choose another platform"
              @click="choosePlatformOpen = true"
            />
          </section>

          <UiFileUpload
            v-if="
              !loading &&
              (state === 'close' ||
                state === 'unrecognized' ||
                (state === 'recognized' && csvMode))
            "
            ref="uploadRef"
            compact
            multiple
            hide-file-list
            hide-rejections
            :title="
              excelInstead
                ? 'Add the Excel workbook'
                : missingMainCsv
                  ? 'Add submission.csv'
                  : state === 'recognized'
                    ? 'Add more CSV files'
                    : 'Add a corrected worksheet'
            "
            description="Drop it here, or click to browse."
            :accept="excelInstead ? '.xlsx,.xlsm,.xls' : SHEET_ACCEPT"
            @on-change="addSheets"
          />

          <form
            v-if="sendPanelOpen"
            class="border-default space-y-3 rounded-lg border p-4 text-sm"
            @submit.prevent="sendWorksheetForReview"
          >
            <h4 class="font-semibold">Send it to us</h4>

            <p class="text-muted text-xs">
              Your batch stays on this step until we reply, within 7 days.
            </p>

            <UFormField label="Conference platform" required
              ><UInput
                v-model="otherPlatformName"
                placeholder="e.g. Oxford Abstracts, ConfTool"
                :maxlength="100"
                required
                class="w-full"
            /></UFormField>

            <UFormField
              label="Worksheet details"
              required
              description="Tell us where the export comes from, what it contains and any special columns."
              :hint="`${worksheetDetails.length}/${REQUEST_DETAIL_MAX_LENGTH} characters`"
            >
              <UTextarea
                v-model="worksheetDetails"
                placeholder="e.g. Our conference platform exports one row per poster, with author details on a separate sheet."
                :maxlength="REQUEST_DETAIL_MAX_LENGTH"
                :rows="3"
                required
                class="w-full"
              />
            </UFormField>

            <UFormField
              label="Why should we support this format?"
              required
              description="Explain how support would help your conference or other organizers."
              :hint="`${supportReason.length}/${REQUEST_DETAIL_MAX_LENGTH} characters`"
            >
              <UTextarea
                v-model="supportReason"
                placeholder="e.g. Our annual conference uses this platform for 200 posters, and support would avoid retyping their details."
                :maxlength="REQUEST_DETAIL_MAX_LENGTH"
                :rows="3"
                required
                class="w-full"
              />
            </UFormField>

            <UFormField
              label="Worksheet files"
              required
              :error="
                tooManyOtherFiles
                  ? `Add up to ${MAX_CONFERENCE_WORKSHEET_FILES} files.`
                  : undefined
              "
            >
              <ul v-if="otherFiles.length" class="mb-2 space-y-1 text-xs">
                <li
                  v-for="file in otherFiles"
                  :key="file.name"
                  class="flex items-center justify-between gap-2"
                >
                  <span class="break-all">{{ file.name }}</span>

                  <UButton
                    color="neutral"
                    variant="ghost"
                    icon="i-lucide-x"
                    size="xs"
                    :aria-label="`Remove ${file.name}`"
                    @click="
                      otherFiles = otherFiles.filter((entry) => entry !== file)
                    "
                  />
                </li>
              </ul>

              <UiFileUpload
                ref="otherUploadRef"
                compact
                multiple
                hide-file-list
                title="Add your worksheet files"
                :description="`Drag and drop up to ${MAX_CONFERENCE_WORKSHEET_FILES} files here, or click to browse.`"
                hint="Spreadsheet, CSV, TSV, JSON or XML, up to 10 MB each."
                :accept="CONFERENCE_WORKSHEET_ACCEPT"
                :validate-file="conferenceWorksheetRejection"
                @on-change="addRequestFiles"
              />
            </UFormField>

            <WorksheetContactEmail
              v-model:email="contactEmail"
              v-model:confirmed="contactConfirmed"
              help="We'll get back to you here within 7 days."
            />

            <UButton
              type="submit"
              label="Send it to us"
              icon="i-lucide-send"
              :loading="sendingToTeam"
              :disabled="
                !otherPlatformName.trim() ||
                !otherFiles.length ||
                tooManyOtherFiles ||
                !requestDetailsReady ||
                !contactReady
              "
            />

            <UButton
              color="neutral"
              variant="ghost"
              label="Cancel"
              @click="sendPanelOpen = false"
            />

            <p v-if="sendError" class="text-warning" role="alert">
              {{ sendError }}
            </p>
          </form>
        </template>
      </div>
    </template>
  </UCollapsible>
</template>
