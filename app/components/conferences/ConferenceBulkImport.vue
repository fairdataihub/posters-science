<script setup lang="ts">
import type { ColumnDef } from "@tanstack/vue-table";
import {
  ALLOWED_POSTER_FILE_LABEL,
  MAX_POSTER_FILE_SIZE_LABEL,
  posterFileRejectionReason,
} from "#shared/utils/posterFile";
import {
  posterUploadBaseName,
  posterUploadPathHint,
} from "#shared/utils/bulkPosterUploadFileName";
import {
  applyBulkImportConferenceToForm,
  bulkImportConferenceFormValid,
  bulkImportConferenceFromForm,
  bulkImportConferenceYearMismatch,
  emptyBulkImportConferenceForm,
  type BulkImportConferenceFormState,
} from "#shared/types/bulkImportConference";
import { z } from "zod";
import { CalendarDate } from "@internationalized/date";
import {
  BULK_IMPORT_UNTITLED_NAME,
  bulkImportEditableName,
  bulkImportNameSchema,
  normalizeBulkImportWizardStep,
} from "#shared/types/bulkImportWizard";
import {
  StrictConferenceSchema,
  SUGGESTED_LICENSE_IDS,
} from "~/utils/poster_schema";
import DateRangePicker from "~/components/ui/DateRangePicker.vue";
import { useConferenceDateRangePicker } from "~/composables/useConferenceDateRangePicker";
import type { BulkImportSubmissionSummary } from "#shared/types/bulkImportLicenses";
import {
  BULK_IMPORT_ACCEPTABLE_LICENSES,
  bulkImportLicenseInfoUrl,
} from "#shared/data/bulkImportAcceptableLicenses";
import identifierTypes from "@/assets/data/identifier-types.json";
import type { BulkImportWizardStep } from "#shared/types/bulkImportWizard";

import type {
  BulkImportStagedPoster,
  BulkPosterSubmissionJob,
} from "#shared/types/bulkPosterSubmissionJob";
import type {
  BulkImportBatchItem,
  BulkImportBatchItemStatus,
  BulkImportSubmissionRow,
} from "#shared/types/conferenceBulkImport";
import { buildSubmissionRowsFromSeparateUpload } from "~/utils/conferenceBulkImportSubmissions";
import { buildSpreadsheetRowsForUniformLicense } from "~/utils/conferenceImportSpreadsheet";
import type { UpdateBulkJobBody } from "~~/server/utils/bulkJobPatchBody";
import {
  createBulkPosterSubmissionJob,
  getBulkPosterSubmissionJob,
  syncBulkStagedPostersFromStorage,
  updateBulkPosterSubmissionJob,
  deleteAllBulkStagedPosters,
  deleteBulkStagedPoster,
  uploadBulkPosterSubmissionFile,
  submitBulkPosterSubmissionJob,
  applyBulkSubmissionMetadataToPosters,
  discardFailedBulkExtractions,
  getBulkImportExtractionStatus,
  stopBulkExtractions,
  resumeBulkExtractions,
} from "~/utils/bulkPosterSubmissionJobClient";
import { BULK_EXTRACTION_STOPPED_ERROR } from "#shared/bulkImportStopExtraction";
import {
  BULK_POSTER_UPLOAD_ACCEPT,
  expandBulkPosterUploadSelection,
  isBulkPosterArchive,
  readBulkPosterUploadDataTransfer,
} from "~/utils/bulkPosterUploadExpansion";
import { shareBulkCompletionPath, shareNewBulkPath } from "~/utils/sharePaths";
import BulkImportMetadataReview from "~/components/conferences/BulkImportMetadataReview.vue";
import type { PreviewValidationGroup } from "~/components/conferences/BulkImportMetadataReview.vue";
import type { BulkImportStepBlock } from "~/composables/useBulkImportWizard";
import BulkImportSpreadsheetStep from "~/components/conferences/BulkImportSpreadsheetStep.vue";
import BulkImportPublishStep from "~/components/conferences/BulkImportPublishStep.vue";
import BulkPosterSheetMapping from "~/components/conferences/BulkPosterSheetMapping.vue";
import BulkSupportedWorksheets from "~/components/conferences/BulkSupportedWorksheets.vue";
import { SHEET_ACCEPT, isPosterWorksheet } from "~/utils/sheetFormats";
import type { FeatureFlags } from "#shared/utils/features";

const router = useRouter();
// Optional poster information sheet on the posters step (feature flag).
const { data: featureFlags } = useLazyFetch<FeatureFlags>("/api/features", {
  server: false,
});
/** The flags, waiting for them if the lazy fetch hasn't returned yet. */
async function currentFeatureFlags(): Promise<FeatureFlags | null> {
  if (featureFlags.value) return featureFlags.value;
  try {
    return await $fetch<FeatureFlags>("/api/features");
  } catch {
    return null;
  }
}
const posterSheetRef = ref<InstanceType<typeof BulkPosterSheetMapping> | null>(
  null,
);
const worksheetEnabled = computed(
  () => !!featureFlags.value?.poster_sheet_mapping,
);
const supportedWorksheetsOpen = ref(false);
const queuedSheets = ref<File[]>([]);
async function handOverSheets() {
  await nextTick();
  if (!posterSheetRef.value || !queuedSheets.value.length) return;
  const sheets = queuedSheets.value;
  queuedSheets.value = [];
  void posterSheetRef.value.addSheets(sheets);
}
watch(posterSheetRef, () => {
  void handOverSheets();
});
async function openWorksheetSendForm() {
  if (!(await ensureJobForUploads())) return;
  await nextTick();
  posterSheetRef.value?.openSendForm();
}
const route = useRoute();

function fetchErrorStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  if ("statusCode" in error && typeof error.statusCode === "number") {
    return error.statusCode;
  }
  if (
    "data" in error &&
    error.data &&
    typeof error.data === "object" &&
    "statusCode" in error.data &&
    typeof (error.data as { statusCode: unknown }).statusCode === "number"
  ) {
    return (error.data as { statusCode: number }).statusCode;
  }

  return undefined;
}

function fetchErrorDescription(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  if ("data" in error && error.data && typeof error.data === "object") {
    const data = error.data as { message?: string; statusMessage?: string };

    return data.message ?? data.statusMessage;
  }
  if ("statusMessage" in error && typeof error.statusMessage === "string") {
    return error.statusMessage;
  }

  return undefined;
}

const props = defineProps<{
  initialJobId?: string;
  initialImportName?: string;
  initialStep?: BulkImportWizardStep;
  initialStagedPosters?: BulkImportStagedPoster[];
  resumeLoading?: boolean;
}>();

const emit = defineEmits<{
  /** The job row was created here, on the first upload. */
  "job-created": [jobId: string];
}>();

const toast = useToast();

const stagedPosters = ref<BulkImportStagedPoster[]>([]);

const POSTER_ONLY_HINT = `${ALLOWED_POSTER_FILE_LABEL}, archives (ZIP, 7z, RAR, TAR, TAR.GZ), or folders, up to ${MAX_POSTER_FILE_SIZE_LABEL} per poster file`;

const validatePosterFile = (file: File) =>
  posterFileRejectionReason({
    name: posterUploadBaseName(posterUploadPathHint(file)),
    type: file.type,
    size: file.size,
  });

function validatePosterUploadFile(file: File): string | null {
  if (worksheetEnabled.value && isPosterWorksheet(file.name)) return null;
  if (isBulkPosterArchive(file.name)) {
    if (file.size === 0) {
      return "File is empty. Choose a different file.";
    }

    return null;
  }

  const rejection = validatePosterFile(file);
  if (rejection && file.webkitRelativePath) {
    return null;
  }

  return rejection;
}

function notifySkippedBulkPosterUploads(
  skipped: { name: string; reason: string }[],
) {
  if (skipped.length === 0) return;

  const first = skipped[0]!;
  const extra = skipped.length - 1;

  toast.add({
    title:
      skipped.length === 1 ? "File skipped" : `${skipped.length} files skipped`,
    description:
      extra > 0
        ? `${first.name}: ${first.reason} (+${extra} more)`
        : `${first.name}: ${first.reason}`,
    color: "warning",
  });
}

function onPosterFilesRejected(rejections: { file: File; reason: string }[]) {
  const first = rejections[0];
  if (!first) return;

  toast.add({
    title: "File not accepted",
    description: `${first.file.name}: ${first.reason}`,
    color: "error",
  });
}

type PosterListRowStatus = "uploading" | "stored" | "error";

type PosterListRow = {
  id: string;
  fileName: string;
  filePath?: string;
  status: PosterListRowStatus;
  error?: string;
};

const posterFileUploadRef = ref<{ clearFiles: () => void } | null>(null);
const posterRowStatus = ref<
  Record<string, { status: "uploading" | "error"; error?: string }>
>({});
const activePosterUploads = ref(0);
const posterUploadQueueTotal = ref(0);
const posterUploadQueueFinished = ref(0);
const posterSelectionExpanding = ref(false);
/** Progress (0-100) of each in-flight upload, keyed by file name. */
const posterUploadPercents = ref<Record<string, number>>({});
const POSTER_UPLOAD_CONCURRENCY = 3;
/** Paths with a delete in flight (already removed from the list). */
const stagedPosterDeletingPaths = ref(new Set<string>());
const deleteAllPostersModalOpen = ref(false);
const deleteAllPostersLoading = ref(false);
const discardFailedConfirmOpen = ref(false);
const stagedPostersLoading = ref(false);
const resumeWizardHydrated = ref(false);
const resumeJobLoading = ref(false);

const posterUploadRunning = computed(
  () => activePosterUploads.value > 0 || posterSelectionExpanding.value,
);

const posterUploadProgressVisible = computed(
  () => posterUploadQueueTotal.value > 0,
);

const posterUploadOverallPercent = computed(() => {
  const total = posterUploadQueueTotal.value;
  if (total === 0) return 0;

  const completed = posterUploadQueueFinished.value;
  const inFlightFraction = Object.values(posterUploadPercents.value).reduce(
    (sum, percent) => sum + percent / 100,
    0,
  );

  return Math.min(
    100,
    Math.round(((completed + inFlightFraction) / total) * 100),
  );
});

const posterUploadProgressLabel = computed(() => {
  const total = posterUploadQueueTotal.value;
  if (total === 0) return "";

  const completed = Math.min(posterUploadQueueFinished.value, total);

  return `${completed} of ${total} file${total === 1 ? "" : "s"} uploaded`;
});

function resetPosterUploadProgressIfIdle() {
  if (activePosterUploads.value > 0) return;

  if (
    posterUploadQueueTotal.value > 0 &&
    posterUploadQueueFinished.value >= posterUploadQueueTotal.value
  ) {
    posterUploadQueueTotal.value = 0;
    posterUploadQueueFinished.value = 0;
    posterUploadPercents.value = {};
  }
}

const stagedPosterFileNames = computed(() =>
  stagedPosters.value.map((poster) => poster.fileName),
);

/**
 * Poster file names for linking a poster sheet: stored posters plus files
 * still uploading, so a sheet dropped mid-upload links to every file. The
 * server re-links rows to the stored names once the uploads land.
 */
const posterSheetFileNames = computed(() => {
  const names = new Map<string, string>();
  for (const name of stagedPosterFileNames.value) {
    names.set(name.toLowerCase(), name);
  }
  for (const [name, state] of Object.entries(posterRowStatus.value)) {
    if (state.status === "uploading" && !names.has(name.toLowerCase())) {
      names.set(name.toLowerCase(), name);
    }
  }

  return [...names.values()];
});

const posterListRows = computed((): PosterListRow[] => {
  const byKey = new Map<string, PosterListRow>();

  for (const poster of stagedPosters.value) {
    const rowStatus = posterRowStatus.value[poster.fileName];
    byKey.set(poster.fileName.toLowerCase(), {
      id: poster.filePath,
      fileName: poster.fileName,
      filePath: poster.filePath,
      status: rowStatus?.status === "uploading" ? "uploading" : "stored",
      error: rowStatus?.error,
    });
  }

  for (const [fileName, state] of Object.entries(posterRowStatus.value)) {
    const key = fileName.toLowerCase();
    if (byKey.has(key)) {
      const row = byKey.get(key)!;
      if (state.status === "uploading") row.status = "uploading";
      if (state.status === "error") {
        row.status = "error";
        row.error = state.error;
      }
      continue;
    }

    byKey.set(key, {
      id: `upload-${key}`,
      fileName,
      status: state.status,
      error: state.error,
    });
  }

  return [...byKey.values()].sort((a, b) =>
    a.fileName.localeCompare(b.fileName, undefined, { sensitivity: "base" }),
  );
});

const postersOpen = ref(true);
const posterAttention = computed(
  () =>
    posterUploadRunning.value ||
    posterListRows.value.some((row) => row.status !== "stored"),
);
watch(
  [worksheetEnabled, posterAttention, () => posterListRows.value.length],
  ([enabled, attention, count]) => {
    postersOpen.value = !enabled || attention || count === 0;
  },
);
const posterSectionSummary = computed(() => {
  const uploaded = posterListRows.value.filter(
    (row) => row.status === "stored",
  ).length;
  const uploading = posterListRows.value.filter(
    (row) => row.status === "uploading",
  ).length;
  const failed = posterListRows.value.filter(
    (row) => row.status === "error",
  ).length;

  return [
    `${uploaded} uploaded`,
    uploading ? `${uploading} uploading` : "",
    failed ? `${failed} failed and will be left out` : "",
  ]
    .filter(Boolean)
    .join(" · ");
});
const uploadFooterSummary = computed(() => {
  const uploading = posterListRows.value.filter(
    (row) => row.status === "uploading",
  ).length;
  const ready = stagedPosters.value.length;
  const worksheet = posterSheetRef.value?.summary;

  return {
    tone: worksheet?.tone ?? "neutral",
    text: [
      `${ready} ${ready === 1 ? "poster" : "posters"} ready`,
      uploading ? `${uploading} uploading` : "",
      worksheet?.text,
    ]
      .filter(Boolean)
      .join(" · "),
  };
});

function clearPosterRowStatus(fileName: string) {
  const { [fileName]: _removed, ...rest } = posterRowStatus.value;
  posterRowStatus.value = rest;
}

async function onPosterFilesSelected(files: File[]) {
  if (files.length === 0) return;

  const flags = await currentFeatureFlags();
  if (flags) featureFlags.value = flags;
  if (!(await ensureJobForUploads())) {
    posterFileUploadRef.value?.clearFiles();

    return;
  }

  const batch = [...files];
  posterFileUploadRef.value?.clearFiles();

  posterSelectionExpanding.value = true;

  let posterFiles: File[] = [];

  try {
    const expanded = await expandBulkPosterUploadSelection(batch, {
      keepSheets: worksheetEnabled.value,
    });
    if (expanded.sheets.length) {
      queuedSheets.value.push(...expanded.sheets);
      await handOverSheets();
    }
    notifySkippedBulkPosterUploads(expanded.skipped);
    posterFiles = expanded.files;
  } catch {
    toast.add({
      title: "Could not read files",
      description:
        "Try again with individual poster files or a smaller archive.",
      color: "error",
    });

    return;
  } finally {
    posterSelectionExpanding.value = false;
  }

  if (posterFiles.length === 0) {
    return;
  }

  const duplicateEntries: { file: File; existing: BulkImportStagedPoster }[] =
    [];
  const filesToUpload: File[] = [];

  for (const file of posterFiles) {
    const existing = findStagedPosterByFileName(file.name);
    if (existing) {
      duplicateEntries.push({ file, existing });
    } else {
      filesToUpload.push(file);
    }
  }

  if (duplicateEntries.length > 0) {
    const choice = await askDuplicateReplace(
      duplicateEntries.map((entry) => entry.file.name),
    );

    if (choice === "cancel") {
      return;
    }

    if (choice === "replace") {
      try {
        await Promise.all(
          duplicateEntries.map((entry) =>
            deleteBulkStagedPoster(jobId.value!, entry.existing.filePath),
          ),
        );
        const job = await getBulkPosterSubmissionJob(jobId.value!);
        stagedPosters.value = job.stagedPosters ?? [];
        applyBatchStateFromJob(job);
        for (const entry of duplicateEntries) {
          clearPosterRowStatus(entry.file.name);
        }
        filesToUpload.push(...duplicateEntries.map((entry) => entry.file));
      } catch (error) {
        toast.add({
          title: "Could not replace files",
          description:
            fetchErrorDescription(error) ??
            "The existing files could not be removed from storage.",
          color: "error",
        });

        return;
      }
    }
  }

  if (filesToUpload.length === 0) {
    return;
  }

  posterUploadQueueTotal.value += filesToUpload.length;

  // Upload a few in parallel instead of one at a time.
  const queue = [...filesToUpload];
  const worker = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      await uploadPosterFileImmediately(file);
      posterUploadQueueFinished.value += 1;
    }
  };
  await Promise.all(
    Array.from(
      { length: Math.min(POSTER_UPLOAD_CONCURRENCY, queue.length) },
      worker,
    ),
  );

  resetPosterUploadProgressIfIdle();
}

const uniformLicense = ref<string>("");

/**
 * Bulk keeps its own acceptable license list, grouped like the single-poster
 * picker (LICENSE_OPTIONS_WITH_SUGGESTED): "Suggested" first, then all.
 */
const uniformLicenseSelectItems: {
  type?: "label" | "separator";
  label?: string;
  value?: string;
  /** Page explaining the license, linked from the dropdown. */
  url?: string;
}[] = (() => {
  const items = BULK_IMPORT_ACCEPTABLE_LICENSES.map(({ label, value }) => ({
    label,
    value,
    url: bulkImportLicenseInfoUrl(value),
  }));
  const suggested = SUGGESTED_LICENSE_IDS.flatMap((id) =>
    items.filter((item) => item.value === id),
  );

  return [
    { type: "label" as const, label: "Suggested" },
    ...suggested,
    { type: "separator" as const },
    { type: "label" as const, label: "All Licenses" },
    ...items,
  ];
})();

const submissionRows = ref<BulkImportSubmissionRow[]>([]);
const submissionLoading = ref(false);
/** User confirmed extracted metadata may be inaccurate and needs review. */
const extractionAccuracyConfirmed = ref(false);

const uploadStepComplete = computed(() => stagedPosters.value.length > 0);

const canProceedFromReview = computed(() => {
  if (submissionRows.value.length === 0) return false;

  return submissionRows.value.every((row) => row.status === "ready");
});

const conferenceIdentifierTypeOptions = identifierTypes.map((entry) => ({
  label: entry.label,
  value: entry.value,
}));

const conferenceForm = reactive<BulkImportConferenceFormState>(
  emptyBulkImportConferenceForm(),
);

const { conferenceDateRange } = useConferenceDateRangePicker({
  startDate: toRef(conferenceForm, "conferenceStartDate"),
  endDate: toRef(conferenceForm, "conferenceEndDate"),
});
const showConferenceIdentifierDetails = computed(
  () => conferenceForm.conferenceIdentifier.trim().length > 0,
);

const conferenceStepComplete = computed(() =>
  bulkImportConferenceFormValid(conferenceForm),
);

const licenseStepComplete = computed(() =>
  Boolean(uniformLicense.value.trim()),
);

watch(
  () => conferenceForm.conferenceIdentifier,
  (identifier) => {
    if (!identifier.trim()) {
      conferenceForm.conferenceIdentifierType = "";
      conferenceForm.conferenceSchemaUri = "";
    }
  },
);

const conferenceYearOptions = Array.from(
  { length: new Date().getFullYear() + 1 - 2000 + 1 },
  (_, i) => new Date().getFullYear() + 1 - i,
).map((y) => ({ label: String(y), value: y }));

/** Once a year is picked, the date picker opens on January 1 of it and hides earlier dates. */
const conferenceYearStart = computed(() =>
  conferenceForm.conferenceYear
    ? new CalendarDate(conferenceForm.conferenceYear, 1, 1)
    : undefined,
);

const batchNameFormSchema = z.object({ importName: bulkImportNameSchema });

const conferenceFormSchema = StrictConferenceSchema.extend({
  conferenceYear: z.number({ error: "Conference year is required" }),
}).refine(
  (form) =>
    !bulkImportConferenceYearMismatch(form as BulkImportConferenceFormState),
  {
    path: ["conferenceStartDate"],
    error:
      "The conference date range (specifically the start date) must match the selected conference year",
  },
);

const licenseFormSchema = z.object({
  uniformLicense: z.string().trim().min(1, { error: "License is required" }),
});

/** The UForm methods the step save handlers use. */
type StepForm = { validate: (opts?: { silent?: boolean }) => Promise<unknown> };
const batchNameFormRef = ref<StepForm | null>(null);
const conferenceFormRef = ref<StepForm | null>(null);
const licenseFormRef = ref<StepForm | null>(null);

/** Show the form's field errors; true when valid (or the form isn't shown). */
async function validateStepForm(form: StepForm | null, valid: boolean) {
  if (!form) return valid;

  return (await form.validate({ silent: true })) !== false;
}

/** UForm state; reactive() keeps it linked to the wizard's own ref. */
const licenseFormState = reactive({ uniformLicense });

/**
 * Saves the conference or license (the server merges it into the job summary)
 * and returns the summary as it was before, to tell whether it changed.
 */
async function mergeJobSubmissionSummary(
  patch: Pick<UpdateBulkJobBody, "conference" | "uniformLicense">,
): Promise<BulkImportSubmissionSummary | undefined> {
  if (!jobId.value) return undefined;

  const job = await getBulkPosterSubmissionJob(jobId.value);
  const existing = (job.submissionSummary ?? {}) as BulkImportSubmissionSummary;

  await updateBulkPosterSubmissionJob(jobId.value, patch);

  return existing;
}

/** Declared before wizard composable (step completion reads batch state). */
const batchItems = ref<BulkImportBatchItem[]>([]);
const metadataRefreshKey = ref(0);
const bulkMetadataValidation = ref({
  allValid: false,
  invalidCount: 0,
  pending: true,
});

function onBulkMetadataValidationChange(payload: {
  allValid: boolean;
  invalidCount: number;
  pending: boolean;
}) {
  bulkMetadataValidation.value = payload;
}

const canContinueFromPreviewStep = computed(
  () =>
    batchHasCompletedExtractions.value &&
    bulkMetadataValidation.value.allValid &&
    !bulkMetadataValidation.value.pending,
);
const batchImportFinished = ref(false);
const batchImportRunning = ref(false);
const batchExtractionStatusesLoading = ref(false);
/**
 * Rows are first built from the saved job (all "waiting in queue"), so the
 * table waits for the first status check instead of flashing those.
 */
const batchExtractionStatusesFetched = ref(false);
const batchHasCompletedExtractions = computed(() =>
  batchItems.value.some((item) => item.status === "completed"),
);

const {
  wizardSteps,
  currentStep,
  currentStepNumber,
  importName,
  importNameTrimmed,
  importNameValid,
  jobId,
  headerTitle,
  canGoToStep,
  stepIsDone,
  stepIsActive,
  setupSaved,
  defineStepHandlers,
  stepTransitionPending,
  openStep,
  continueStep,
  backStep,
  resumeStep,
  BULK_IMPORT_NAME_MAX_LENGTH,
  BULK_IMPORT_NAME_MIN_LENGTH,
} = useBulkImportWizard({
  initialJobId: props.initialJobId,
  initialImportName: props.initialImportName,
  initialStep: normalizeBulkImportWizardStep(props.initialStep),
  onStepOpened: (step) => void persistWizardStep(step),
  onStepBlocked: (block) =>
    toast.add({
      title: block.title,
      description: block.description,
      color: "warning",
    }),
});

/** Batch name UForm state; reactive() keeps it linked to the wizard's ref. */
const batchNameFormState = reactive({ importName });

watch(
  () => props.initialJobId,
  (id) => {
    if (id) jobId.value = id;
  },
  { immediate: true },
);

watch(
  () => props.initialImportName,
  (name) => {
    if (typeof name === "string" && name.length > 0) {
      importName.value = bulkImportEditableName(name);
    }
  },
  { immediate: true },
);

/** Block step UI until a resumed job is fully hydrated (including extraction status). */
const wizardResumePending = computed(
  () => Boolean(props.initialJobId) && !resumeWizardHydrated.value,
);

const posterStorageListLoading = computed(
  () =>
    Boolean(props.resumeLoading) ||
    stagedPostersLoading.value ||
    (Boolean(props.initialJobId) && !resumeWizardHydrated.value),
);

function resolveResumeWizardStep(): BulkImportWizardStep {
  const fromProps = normalizeBulkImportWizardStep(props.initialStep);
  if (fromProps) return fromProps;

  return "upload";
}

function applyLicenseSummaryFromJob(job: BulkPosterSubmissionJob) {
  const summary = job.submissionSummary as BulkImportSubmissionSummary | null;

  if (summary?.uniformLicense?.trim()) {
    uniformLicense.value = summary.uniformLicense;
  } else if (Array.isArray(summary?.licenseSpreadsheetRows)) {
    const rows = summary.licenseSpreadsheetRows as { license?: string }[];
    const firstLicense = rows.find((row) => row.license?.trim())?.license;
    if (firstLicense) uniformLicense.value = firstLicense;
  }

  applyBulkImportConferenceToForm(conferenceForm, summary?.conference);
}

function applyJobSnapshot(job: BulkPosterSubmissionJob) {
  jobId.value = job.id;
  importName.value = bulkImportEditableName(job.name);
  applyLicenseSummaryFromJob(job);
  applyBatchStateFromJob(job);
}

function shouldHydrateExtractionStatuses(
  job: BulkPosterSubmissionJob,
): boolean {
  const summary = job.submissionSummary as BulkImportSubmissionSummary | null;
  const created = summary?.createdPosters ?? [];
  if (created.length === 0) return false;

  return (
    job.status === "processing" ||
    job.status === "completed" ||
    job.status === "failed"
  );
}

function isExtractionProgressWizardStep(step: BulkImportWizardStep): boolean {
  return (
    step === "submit" ||
    step === "review" ||
    step === "preview" ||
    step === "publish"
  );
}

async function loadBatchExtractionStatusesFromItems() {
  if (!batchItems.value.some((item) => item.extractionJobId)) return;

  if (!batchExtractionStatusesLoading.value) {
    batchExtractionStatusesLoading.value = true;
  }

  try {
    await refreshBatchExtractionStatuses();
    scheduleBatchExtractionPolling();
  } finally {
    batchExtractionStatusesLoading.value = false;
  }
}

/**
 * Set when a batch last opened on an older release was sent back to the
 * first step, so the organizer sees steps added since. Shown once.
 */
const releaseResetNotice = ref(false);

async function ensureResumeJobLoaded() {
  const id = props.initialJobId ?? jobId.value;
  if (!id || resumeJobLoading.value) return;

  resumeJobLoading.value = true;
  stagedPosters.value = [];

  try {
    const job = await getBulkPosterSubmissionJob(id);

    if (job.status === "completed") {
      try {
        const completion = await $fetch<{
          awaitingEmbargoRelease?: boolean;
          completedAt?: string | null;
        }>(`/api/bulk-poster-submissions/${job.id}/completion`);
        if (!completion.awaitingEmbargoRelease && completion.completedAt) {
          await navigateTo(shareBulkCompletionPath(job.id));

          return;
        }
      } catch {
        await navigateTo(shareBulkCompletionPath(job.id));

        return;
      }
    }

    let step =
      normalizeBulkImportWizardStep(job.wizardStep) ??
      resolveResumeWizardStep();
    /** Kept at Submit: published, or waiting for an embargo to end. */
    let pinnedToPublish = false;

    if (job.status !== "completed") {
      try {
        const completion = await $fetch<{
          allPublishedOnPlatform?: boolean;
          awaitingEmbargoRelease?: boolean;
        }>(`/api/bulk-poster-submissions/${job.id}/completion`);
        if (
          completion.allPublishedOnPlatform &&
          completion.awaitingEmbargoRelease
        ) {
          step = "publish";
          pinnedToPublish = true;
        }
      } catch {
        // Keep saved wizard step.
      }
    } else {
      step = "publish";
      pinnedToPublish = true;
    }

    // A batch last opened on a lower release (each deploy is one) starts
    // again at the first step, so the organizer walks through any steps
    // added since. Progress is kept; Continue moves forward again. A page
    // loaded before a deploy (lower than the batch) leaves it alone.
    // Only while poster worksheets are on: with the flag off there are no new
    // steps to see, so production batches aren't sent back on every deploy.
    // Unstamped batches are sent back once when the flag is turned on.
    const firstStep = wizardSteps[0]!.id;
    const release = Number(useRuntimeConfig().public.wizardRelease) || 0;
    const flags = await currentFeatureFlags();
    if (flags?.poster_sheet_mapping && (job.wizardRelease ?? -1) < release) {
      const sendBack = !pinnedToPublish && step !== firstStep;
      if (sendBack) {
        step = firstStep;
        releaseResetNotice.value = true;
      }
      void updateBulkPosterSubmissionJob(job.id, {
        releaseSeen: true,
        ...(sendBack && { wizardStep: firstStep }),
      }).catch(() => {
        // Seen again next time; nothing is lost.
      });
    }

    if (
      shouldHydrateExtractionStatuses(job) &&
      isExtractionProgressWizardStep(step)
    ) {
      batchExtractionStatusesLoading.value = true;
    }

    applyJobSnapshot(job);
    await resumeStep(step);
    resumeWizardHydrated.value = true;

    const path = shareNewBulkPath({ jobId: job.id });
    if (typeof path !== "string" && route.query.jobId !== job.id) {
      await router.replace(path);
    }
  } catch {
    resumeWizardHydrated.value = true;
  } finally {
    resumeJobLoading.value = false;
    batchExtractionStatusesLoading.value = false;
  }
}

watch(
  () => props.initialJobId,
  (id) => {
    if (!id) {
      resumeWizardHydrated.value = false;
      stagedPosters.value = [];

      return;
    }
    resumeWizardHydrated.value = false;
    void ensureResumeJobLoaded();
  },
  { immediate: true },
);

const currentStepTask = computed(
  () => wizardSteps.find((step) => step.id === currentStep.value)?.task ?? "",
);

const batchNameSaving = ref(false);

const stepperScrollRef = ref<HTMLElement | null>(null);
const stepItemEls = ref<(HTMLElement | null)[]>([]);

function setStepItemEl(el: unknown, index: number) {
  stepItemEls.value[index] = el instanceof HTMLElement ? el : null;
}

/** Keep the active step in the second slot: one prior step visible, rest ahead. */
function scrollActiveStepToSecondSlot(behavior: ScrollBehavior = "smooth") {
  const container = stepperScrollRef.value;
  if (!container) return;

  const activeIndex = wizardSteps.findIndex(
    (step) => step.id === currentStep.value,
  );
  if (activeIndex < 0) return;

  const previousEl =
    activeIndex > 0 ? stepItemEls.value[activeIndex - 1] : null;

  let targetLeft = 0;

  if (previousEl) {
    const containerRect = container.getBoundingClientRect();
    const previousRect = previousEl.getBoundingClientRect();
    targetLeft =
      container.scrollLeft + (previousRect.left - containerRect.left);
  }

  const maxScroll = Math.max(0, container.scrollWidth - container.clientWidth);
  container.scrollTo({
    left: Math.min(Math.max(0, targetLeft), maxScroll),
    behavior,
  });
}

/**
 * While a resumed job is loading, the step is not known yet (it starts at the
 * default and then jumps). Show every tab neutral until it is, so highlights
 * and checkmarks don't flicker.
 */
function stepShownActive(step: BulkImportWizardStep) {
  return !wizardResumePending.value && stepIsActive(step);
}

function stepShownDone(step: BulkImportWizardStep) {
  return !wizardResumePending.value && stepIsDone(step);
}

watch(currentStep, () => {
  if (wizardResumePending.value) return;
  nextTick(() => scrollActiveStepToSecondSlot());
});

// Jump (no animation) to the resumed step once it is known.
watch(wizardResumePending, (pending, wasPending) => {
  if (wasPending && !pending) {
    nextTick(() => scrollActiveStepToSecondSlot("instant"));
  }
});

onMounted(() => {
  nextTick(() => scrollActiveStepToSecondSlot("instant"));
});

async function persistWizardStep(step: BulkImportWizardStep) {
  if (!jobId.value) return;

  try {
    await updateBulkPosterSubmissionJob(jobId.value, { wizardStep: step });
  } catch {
    toast.add({
      title: "Could not save progress",
      description: "Your step change was not saved. Try again in a moment.",
      color: "warning",
    });
  }
}

async function refreshStagedPostersFromStorage() {
  if (!jobId.value || stagedPostersLoading.value) return;

  stagedPostersLoading.value = true;

  try {
    const result = await syncBulkStagedPostersFromStorage(jobId.value);
    stagedPosters.value = result.stagedPosters;
  } catch {
    try {
      const job = await getBulkPosterSubmissionJob(jobId.value);
      stagedPosters.value = job.stagedPosters ?? [];
    } catch {
      // Keep the last known list if sync and fetch both fail.
    }
  } finally {
    stagedPostersLoading.value = false;
  }
}

watch(
  () => route.fullPath,
  () => {
    if (currentStep.value === "preview") {
      metadataRefreshKey.value += 1;
    }
  },
);

onBeforeUnmount(() => {
  stopBatchExtractionPolling();
});

async function persistSetupJob(): Promise<string> {
  // Posters can be added before the batch is named; save a placeholder until then.
  const name = importNameValid.value
    ? importNameTrimmed.value
    : BULK_IMPORT_UNTITLED_NAME;

  if (jobId.value) {
    try {
      const job = await updateBulkPosterSubmissionJob(jobId.value, { name });

      return job.id;
    } catch (error) {
      if (fetchErrorStatusCode(error) !== 404) {
        throw error;
      }
      jobId.value = null;
    }
  }

  const job = await createBulkPosterSubmissionJob({ name });
  jobId.value = job.id;

  return job.id;
}

/**
 * The job row is created on the first upload. Uploads don't wait for a batch
 * name: without one it is saved as untitled, and the name field asks for one
 * (it is required before continuing). Returns false when the job can't be saved.
 */
async function ensureJobForUploads(): Promise<boolean> {
  if (jobId.value) return true;

  if (!importNameValid.value) {
    void validateStepForm(batchNameFormRef.value, false);
  }

  batchNameSaving.value = true;
  let savedJobId: string;
  try {
    savedJobId = await persistSetupJob();
  } catch (error) {
    toast.add({
      title: "Could not start import",
      description:
        fetchErrorDescription(error) ??
        "We could not save this bulk import. Please try again.",
      color: "error",
    });

    return false;
  } finally {
    batchNameSaving.value = false;
  }

  // Tell the page first, so adding ?jobId does not remount this wizard.
  emit("job-created", savedJobId);
  const path = shareNewBulkPath({ jobId: savedJobId });
  if (typeof path !== "string" && route.query.jobId !== savedJobId) {
    await router.replace(path);
  }

  return true;
}

async function refreshSubmissionRows() {
  submissionLoading.value = true;

  try {
    let license = uniformLicense.value.trim();

    if (!license && jobId.value) {
      const job = await getBulkPosterSubmissionJob(jobId.value);
      const summary = job.submissionSummary as
        | BulkImportSubmissionSummary
        | null
        | undefined;
      license = summary?.uniformLicense?.trim() ?? "";
    }

    if (license && stagedPosterFileNames.value.length > 0) {
      submissionRows.value = buildSubmissionRowsFromSeparateUpload({
        spreadsheetRows: buildSpreadsheetRowsForUniformLicense(
          stagedPosterFileNames.value,
          license,
        ),
        posterFileNames: stagedPosterFileNames.value,
      });

      return;
    }

    submissionRows.value = [];
  } finally {
    submissionLoading.value = false;
  }
}

function findStagedPosterByFileName(fileName: string) {
  return stagedPosters.value.find(
    (poster) =>
      poster.fileName.localeCompare(fileName, undefined, {
        sensitivity: "base",
      }) === 0,
  );
}

const duplicateReplaceModalOpen = ref(false);
const duplicateReplaceNames = ref<string[]>([]);
let duplicateReplaceResolve:
  | ((choice: "replace" | "skip" | "cancel") => void)
  | null = null;

function resolveDuplicateReplace(choice: "replace" | "skip" | "cancel") {
  if (!duplicateReplaceResolve) return;

  const resolve = duplicateReplaceResolve;
  duplicateReplaceResolve = null;
  duplicateReplaceModalOpen.value = false;
  resolve(choice);
}

function askDuplicateReplace(fileNames: string[]) {
  return new Promise<"replace" | "skip" | "cancel">((resolve) => {
    duplicateReplaceResolve = resolve;
    duplicateReplaceNames.value = fileNames;
    void nextTick(() => {
      duplicateReplaceModalOpen.value = true;
    });
  });
}

async function uploadPosterFileImmediately(file: File) {
  if (!jobId.value) return;

  const rejection = validatePosterUploadFile(file);
  if (rejection) {
    toast.add({
      title: "File not accepted",
      description: `${file.name}: ${rejection}`,
      color: "error",
    });

    return;
  }

  posterRowStatus.value = {
    ...posterRowStatus.value,
    [file.name]: { status: "uploading" },
  };
  activePosterUploads.value += 1;

  try {
    const response = await uploadBulkPosterSubmissionFile(jobId.value, file, {
      onUploadProgress: (percent) => {
        posterUploadPercents.value = {
          ...posterUploadPercents.value,
          [file.name]: percent,
        };
      },
    });
    // Responses can arrive out of order, so only merge in this file's entry.
    const uploaded = response.job.stagedPosters?.find(
      (poster) => poster.filePath === response.filePath,
    );
    stagedPosters.value = uploaded
      ? [
          ...stagedPosters.value.filter(
            (poster) => poster.fileName !== uploaded.fileName,
          ),
          uploaded,
        ].sort((a, b) =>
          a.fileName.localeCompare(b.fileName, undefined, {
            sensitivity: "base",
          }),
        )
      : (response.job.stagedPosters ?? stagedPosters.value);
    if (batchImportFinished.value) {
      applyBatchStateFromJob(response.job);
      await refreshSubmissionRows();
    }
    clearPosterRowStatus(file.name);
    void persistWizardStep("upload");
  } catch (error) {
    posterRowStatus.value = {
      ...posterRowStatus.value,
      [file.name]: {
        status: "error",
        error:
          fetchErrorDescription(error) ??
          (fetchErrorStatusCode(error) === 413
            ? `File is too large. Maximum size is ${MAX_POSTER_FILE_SIZE_LABEL}.`
            : "Upload failed"),
      },
    };
  } finally {
    const { [file.name]: _done, ...stillUploading } =
      posterUploadPercents.value;
    posterUploadPercents.value = stillUploading;
    activePosterUploads.value = Math.max(0, activePosterUploads.value - 1);
    resetPosterUploadProgressIfIdle();
  }
}

function removeStagedPosterByPath(filePath: string) {
  const poster = stagedPosters.value.find(
    (entry) => entry.filePath === filePath,
  );
  if (poster) void removeStagedPoster(poster);
}

async function removeAllStagedPosters() {
  if (
    !jobId.value ||
    deleteAllPostersLoading.value ||
    posterUploadRunning.value
  ) {
    return;
  }

  deleteAllPostersLoading.value = true;
  // Optimistic. If it fails, reload from storage since some files may be gone.
  stagedPosters.value = [];
  posterRowStatus.value = {};
  deleteAllPostersModalOpen.value = false;

  try {
    const { job } = await deleteAllBulkStagedPosters(jobId.value);
    stagedPosters.value = job.stagedPosters ?? [];
    applyBatchStateFromJob(job);
    toast.add({
      title: "All posters removed",
      description: "Every staged poster file was deleted from this import.",
      color: "success",
    });
  } catch (error) {
    await refreshStagedPostersFromStorage();
    toast.add({
      title: "Could not remove all posters",
      description:
        fetchErrorDescription(error) ??
        "Some files may still be in storage. Try again or remove them one by one.",
      color: "error",
    });
  } finally {
    deleteAllPostersLoading.value = false;
  }
}

function sortStagedPosters(posters: BulkImportStagedPoster[]) {
  return [...posters].sort((a, b) =>
    a.fileName.localeCompare(b.fileName, undefined, { sensitivity: "base" }),
  );
}

function setStagedPosterDeleting(filePath: string, deleting: boolean) {
  const next = new Set(stagedPosterDeletingPaths.value);
  if (deleting) next.add(filePath);
  else next.delete(filePath);
  stagedPosterDeletingPaths.value = next;
}

/** Optimistic delete: remove from the list now, put it back if the request fails. */
async function removeStagedPoster(poster: BulkImportStagedPoster) {
  if (!jobId.value || stagedPosterDeletingPaths.value.has(poster.filePath)) {
    return;
  }

  setStagedPosterDeleting(poster.filePath, true);
  stagedPosters.value = stagedPosters.value.filter(
    (entry) => entry.filePath !== poster.filePath,
  );
  clearPosterRowStatus(poster.fileName);

  try {
    const { job } = await deleteBulkStagedPoster(jobId.value, poster.filePath);
    // Don't take job.stagedPosters here, other deletes may still be in flight.
    applyBatchStateFromJob(job);
  } catch (error) {
    if (
      !stagedPosters.value.some((entry) => entry.filePath === poster.filePath)
    ) {
      stagedPosters.value = sortStagedPosters([...stagedPosters.value, poster]);
    }
    toast.add({
      title: "Could not remove poster",
      description:
        fetchErrorDescription(error) ??
        `${poster.fileName} could not be deleted from storage. Try again.`,
      color: "error",
    });
  } finally {
    setStagedPosterDeleting(poster.filePath, false);
  }
}

const BULK_BATCH_EXTRACTION_POLL_MS = 10_000;
let batchExtractionPollTimer: ReturnType<typeof setTimeout> | undefined;

type BulkExtractionJobStatusResponse = {
  status: string;
  completed: boolean;
  error: string | null;
  imageUrl?: string | null;
};

const batchProgress = computed(() => {
  if (batchItems.value.length === 0) return 0;
  const completed = batchItems.value.filter(
    (item) => item.status === "completed",
  ).length;

  return Math.round((completed / batchItems.value.length) * 100);
});

const batchCompletedCount = computed(
  () => batchItems.value.filter((item) => item.status === "completed").length,
);

const batchFailedCount = computed(
  () => batchItems.value.filter((item) => item.status === "failed").length,
);

// The worker extracts a batch in upload order, so list it that way (top first).
const batchInProgressItems = computed(() => {
  const uploadedAt = new Map(
    stagedPosters.value.map((poster) => [poster.filePath, poster.uploadedAt]),
  );
  const uploadTime = (item: BulkImportBatchItem) =>
    uploadedAt.get(item.filePath ?? "") ?? "";

  return batchItems.value
    .filter((item) => item.status !== "failed")
    .sort((a, b) => uploadTime(a).localeCompare(uploadTime(b)));
});

const batchFailedItems = computed(() =>
  batchItems.value.filter((item) => item.status === "failed"),
);

const batchStillExtractingCount = computed(
  () =>
    batchItems.value.filter(
      (item) => item.status !== "completed" && item.status !== "failed",
    ).length,
);

const batchExtractionsInProgress = computed(
  () => batchStillExtractingCount.value > 0,
);

function batchStatusFromExtractionJob(
  job: BulkExtractionJobStatusResponse,
): BulkImportBatchItemStatus {
  if (job.status === "failed") {
    return job.error === BULK_EXTRACTION_STOPPED_ERROR ? "stopped" : "failed";
  }
  if (job.completed && job.status === "completed") return "completed";
  if (job.status === "pending-extraction") return "waitingInQueue";
  if (job.status === "pending-thumbnail") return "extracting";
  if (job.status === "processing") return "extracting";

  return "waitingInQueue";
}

const batchRetryingJobIds = ref<Set<string>>(new Set());

function isBatchExtractionRetrying(item: BulkImportBatchItem) {
  return (
    item.extractionJobId != null &&
    batchRetryingJobIds.value.has(item.extractionJobId)
  );
}

const batchRetryingAnyFailed = computed(() =>
  batchFailedItems.value.some((item) => isBatchExtractionRetrying(item)),
);

async function retryBatchExtraction(item: BulkImportBatchItem) {
  const extractionJobId = item.extractionJobId;
  if (!extractionJobId || item.status !== "failed") return;

  const retrying = new Set(batchRetryingJobIds.value);
  retrying.add(extractionJobId);
  batchRetryingJobIds.value = retrying;

  try {
    await $fetch(`/api/poster/job/${extractionJobId}/retry`, {
      method: "POST",
    });
    const row = batchItems.value.find((entry) => entry.id === item.id);
    if (row) {
      row.status = "waitingInQueue";
      row.error = undefined;
    }
    scheduleBatchExtractionPolling();
  } catch (error) {
    toast.add({
      title: "Could not retry extraction",
      description:
        fetchErrorDescription(error) ??
        "The extraction job could not be restarted.",
      color: "error",
    });
  } finally {
    const next = new Set(batchRetryingJobIds.value);
    next.delete(extractionJobId);
    batchRetryingJobIds.value = next;
  }
}

async function retryAllFailedBatchExtractions() {
  const failed = batchItems.value.filter(
    (item) => item.status === "failed" && item.extractionJobId,
  );
  await Promise.all(failed.map((item) => retryBatchExtraction(item)));
}

/** Posters still waiting for the worker; only these can be stopped. */
const batchQueuedCount = computed(
  () =>
    batchItems.value.filter((item) => item.status === "waitingInQueue").length,
);

/** Stopped posters still count as unfinished, so Continue waits for a resume. */
const batchStoppedCount = computed(
  () => batchItems.value.filter((item) => item.status === "stopped").length,
);

const stopExtractionLoading = ref(false);

async function pauseBatchExtraction() {
  if (!jobId.value) return;
  stopExtractionLoading.value = true;
  try {
    const { stoppedCount } = await stopBulkExtractions(jobId.value);
    await refreshBatchExtractionStatuses();
    scheduleBatchExtractionPolling();
    toast.add({
      title: "Extraction paused",
      description:
        stoppedCount === 0
          ? "No posters were waiting to be extracted."
          : "Posters already being extracted will finish first.",
      color: "success",
    });
  } catch (error) {
    toast.add({
      title: "Could not pause extraction",
      description:
        fetchErrorDescription(error) ?? "Please try again in a moment.",
      color: "error",
    });
  } finally {
    stopExtractionLoading.value = false;
  }
}

const resumeExtractionLoading = ref(false);

async function resumeBatchExtraction() {
  if (!jobId.value) return;
  resumeExtractionLoading.value = true;
  try {
    await resumeBulkExtractions(jobId.value);
    for (const row of batchItems.value) {
      if (row.status === "stopped") {
        row.status = "waitingInQueue";
        row.error = undefined;
      }
    }
    scheduleBatchExtractionPolling();
  } catch (error) {
    toast.add({
      title: "Could not resume extraction",
      description:
        fetchErrorDescription(error) ?? "Please try again in a moment.",
      color: "error",
    });
  } finally {
    resumeExtractionLoading.value = false;
  }
}

function stopBatchExtractionPolling() {
  if (batchExtractionPollTimer) {
    clearTimeout(batchExtractionPollTimer);
    batchExtractionPollTimer = undefined;
  }
}

function onMetadataWorkbookImported() {
  metadataRefreshKey.value += 1;
}

/** A poster was removed from the review grid: the batch no longer has it. */
function onMetadataPosterRemoved(job: BulkPosterSubmissionJob) {
  stagedPosters.value = sortStagedPosters(job.stagedPosters ?? []);
  applyBatchStateFromJob(job);
  metadataRefreshKey.value += 1;
}

function batchExtractionPollPending() {
  return batchItems.value.some(
    (item) =>
      item.status !== "completed" &&
      item.status !== "failed" &&
      item.status !== "stopped",
  );
}

async function refreshBatchExtractionStatuses() {
  if (!jobId.value) return;
  if (!batchItems.value.some((item) => item.extractionJobId)) return;

  let statusByJobId: Map<string, BulkExtractionJobStatusResponse>;
  try {
    const { jobs } = await getBulkImportExtractionStatus(jobId.value);
    statusByJobId = new Map(jobs.map((job) => [job.jobId, job]));
  } catch {
    // Keep last known statuses if this poll fails; the next poll retries.
    batchExtractionStatusesFetched.value = true;

    return;
  }

  const newlyCompletedPosterIds: number[] = [];
  const thumbnailPosterIds: number[] = [];

  for (const row of batchItems.value) {
    if (!row.extractionJobId) continue;
    const response = statusByJobId.get(row.extractionJobId);
    if (!response) continue;

    const wasTerminal = row.status === "completed" || row.status === "failed";
    const nextStatus = batchStatusFromExtractionJob(response);
    const nextError = response.error?.trim() ? response.error : undefined;
    if (row.status !== nextStatus) row.status = nextStatus;
    if (row.error !== nextError) row.error = nextError;
    if (!wasTerminal && row.status === "completed" && row.posterId != null) {
      newlyCompletedPosterIds.push(row.posterId);
      if (!response.imageUrl?.trim()) thumbnailPosterIds.push(row.posterId);
    }
  }
  batchExtractionStatusesFetched.value = true;

  await Promise.all(
    thumbnailPosterIds.map(async (posterId) => {
      try {
        await $fetch(`/api/poster/${posterId}/thumbnail`, { method: "POST" });
      } catch {
        // Preview step can retry; path copy + worker wake happen in POST.
      }
    }),
  );

  // Extraction overwrites license and conference, so restore them once the
  // whole batch is done instead of once per poster.
  if (newlyCompletedPosterIds.length > 0 && !batchExtractionPollPending()) {
    await applyBatchLicenseAndConferenceToPosters();
  }
}

/** A license or conference edit was saved but not yet copied to the posters. */
const batchMetadataApplyPending = ref(false);

/** Copies the batch license and conference onto every poster in the batch. */
async function applyBatchLicenseAndConferenceToPosters(): Promise<boolean> {
  if (!jobId.value || !batchImportFinished.value) return true;
  try {
    await applyBulkSubmissionMetadataToPosters(jobId.value);
    batchMetadataApplyPending.value = false;
    // Poster previews show these fields, so reload them.
    metadataRefreshKey.value += 1;

    return true;
  } catch {
    // Summary may be incomplete if user has not finished the conference step.
    batchMetadataApplyPending.value = true;

    return false;
  }
}

/** After a license or conference edit; the change is saved either way. */
async function reapplyBatchMetadataAfterEdit() {
  if (await applyBatchLicenseAndConferenceToPosters()) return;
  toast.add({
    title: "Posters not updated yet",
    description:
      "Your change was saved but could not be copied to the posters yet. It will be retried the next time you save this step.",
    color: "warning",
  });
}

function scheduleBatchExtractionPolling() {
  stopBatchExtractionPolling();
  if (
    (currentStep.value !== "submit" &&
      currentStep.value !== "review" &&
      currentStep.value !== "preview" &&
      currentStep.value !== "publish") ||
    !batchImportFinished.value ||
    !batchExtractionPollPending()
  ) {
    return;
  }

  batchExtractionPollTimer = setTimeout(async () => {
    await refreshBatchExtractionStatuses();
    scheduleBatchExtractionPolling();
  }, BULK_BATCH_EXTRACTION_POLL_MS);
}

async function syncSubmitStepBatchProgress() {
  if (!batchImportFinished.value || batchItems.value.length === 0) return;
  await loadBatchExtractionStatusesFromItems();
}

const batchProgressColumns: ColumnDef<BulkImportBatchItem>[] = [
  { id: "batchProgressRow", header: "Poster file", enableSorting: false },
];

const batchFailedColumns: ColumnDef<BulkImportBatchItem>[] = [
  { accessorKey: "fileName", header: "Poster file" },
  { id: "batchError", header: "Error", enableSorting: false },
  { id: "batchFailedActions", header: "", enableSorting: false },
];

const { user: sessionUser } = useUserSession();
// The extraction worker emails this address once every poster has finished.
const completionEmailAddress = computed(
  () => sessionUser.value?.emailAddress || "",
);

const submitStepIntro = computed(() => {
  if (batchImportRunning.value) {
    return "Starting metadata extraction for your posters…";
  }
  if (!batchImportFinished.value) {
    if (!canProceedFromReview.value) {
      return "Resolve license or file issues on earlier steps, then go back to the license step before continuing.";
    }
    if (submissionLoading.value) {
      return "Preparing your batch for AI poster extraction…";
    }

    return "AI extraction fills in each poster's details. Once it finishes, you'll review and correct them on the next step, before anything is published.";
  }
  if (hasUnsubmittedStagedPosters.value) {
    return "AI extraction fills in the details for the new poster files. Once it finishes, you'll review and correct them on the next step, before anything is published.";
  }
  if (batchStoppedCount.value > 0) {
    return "Extraction is paused. Choose Resume extraction to continue.";
  }
  if (batchExtractionsInProgress.value) {
    return "Wait until all posters have had their metadata extracted. You can leave this page and come back later if you are submitting a large batch.";
  }
  if (batchFailedCount.value > 0) {
    return "Some posters could not be extracted. Retry failed items below, or choose Save and Continue when the rest are ready. You will be asked to remove any posters that could not be extracted from the pipeline.";
  }

  return "Extraction is complete. You can continue to the next step.";
});

const submitStepContinueLabel = computed(() => "Save and Continue");

/** Staged posters are waiting for the user to confirm and start extraction. */
const submitStepAwaitingStart = computed(
  () =>
    currentStep.value === "submit" &&
    !batchImportRunning.value &&
    !submissionLoading.value &&
    hasUnsubmittedStagedPosters.value,
);

async function startExtractionAfterConfirm() {
  if (!extractionAccuracyConfirmed.value) return;
  await startImport();
}

function batchStatusLabel(status: BulkImportBatchItemStatus) {
  switch (status) {
    case "queued":
      return "Queued for extraction";
    case "uploading":
      return "Uploading";
    case "waitingInQueue":
      return "Waiting in job queue";
    case "extracting":
      return "Extracting metadata";
    case "completed":
      return "Completed";
    case "failed":
      return "Failed";
    case "stopped":
      return "Paused";
  }
}

function batchStatusColor(
  status: BulkImportBatchItemStatus,
): "success" | "warning" | "error" | "info" | "neutral" {
  switch (status) {
    case "completed":
      return "success";
    case "failed":
      return "error";
    case "extracting":
    case "uploading":
      return "info";
    case "waitingInQueue":
    case "queued":
    case "stopped":
      return "neutral";
    default:
      return "neutral";
  }
}

/** Waiting states use a quiet gray; active and finished states stay solid. */
function batchStatusVariant(
  status: BulkImportBatchItemStatus,
): "solid" | "soft" {
  return status === "waitingInQueue" ||
    status === "queued" ||
    status === "stopped"
    ? "soft"
    : "solid";
}

function batchStatusIcon(
  status: BulkImportBatchItemStatus,
): string | undefined {
  switch (status) {
    case "waitingInQueue":
      return "i-lucide-clock";
    case "stopped":
      return "i-lucide-pause";
    case "uploading":
    case "extracting":
      return "i-lucide-loader-circle";
    default:
      return undefined;
  }
}

function isStagedPosterAlreadySubmitted(
  staged: BulkImportStagedPoster,
  created: BulkImportSubmissionSummary["createdPosters"],
) {
  if (!created?.length) return false;
  if (created.some((entry) => entry.filePath === staged.filePath)) return true;

  return created.some(
    (entry) => !entry.filePath && entry.fileName === staged.fileName,
  );
}

function rebuildBatchItemsFromJobAndStaged(
  summary: BulkImportSubmissionSummary | null,
) {
  const created = summary?.createdPosters ?? [];
  const previousByKey = new Map<string, BulkImportBatchItem>();
  for (const item of batchItems.value) {
    if (item.posterId != null) {
      previousByKey.set(`poster:${item.posterId}`, item);
    }
    if (item.filePath) {
      previousByKey.set(`path:${item.filePath}`, item);
    }
  }

  const items: BulkImportBatchItem[] = created.map((poster) => {
    const prev =
      previousByKey.get(`poster:${poster.posterId}`) ??
      (poster.filePath
        ? previousByKey.get(`path:${poster.filePath}`)
        : undefined);
    const sameJob =
      prev?.extractionJobId != null &&
      prev.extractionJobId === poster.extractionJobId;

    return {
      id: `bulk-poster-${poster.posterId}`,
      fileName: poster.fileName,
      filePath: poster.filePath,
      posterId: poster.posterId,
      extractionJobId: poster.extractionJobId,
      status: sameJob && prev ? prev.status : ("waitingInQueue" as const),
      error: sameJob && prev ? prev.error : undefined,
    };
  });

  for (const staged of stagedPosters.value) {
    if (isStagedPosterAlreadySubmitted(staged, created)) continue;
    items.push({
      id: `bulk-pending-${staged.filePath}`,
      fileName: staged.fileName,
      filePath: staged.filePath,
      status: "queued",
    });
  }

  batchItems.value = items;
}

const hasUnsubmittedStagedPosters = computed(() =>
  stagedPosters.value.some(
    (staged) =>
      !batchItems.value.some(
        (item) =>
          item.posterId != null &&
          (item.filePath === staged.filePath ||
            (!item.filePath && item.fileName === staged.fileName)),
      ),
  ),
);

async function enterSubmitStep() {
  extractionAccuracyConfirmed.value = false;
  await refreshStagedPostersFromStorage();
  await onEnterSubmitStep();

  // The organizer confirmed before the first extraction, so posters added
  // later start extracting on arrival without asking again.
  if (batchImportFinished.value) {
    extractionAccuracyConfirmed.value = true;
    if (hasUnsubmittedStagedPosters.value && !batchImportRunning.value) {
      void startImport();
    }
  }
}

async function onEnterSubmitStep() {
  let job: BulkPosterSubmissionJob | null = null;

  if (jobId.value) {
    try {
      job = await getBulkPosterSubmissionJob(jobId.value);
    } catch {
      // Keep current batch items if refresh fails.
    }
  }

  if (job) {
    if (shouldHydrateExtractionStatuses(job)) {
      batchExtractionStatusesLoading.value = true;
    }
    applyBatchStateFromJob(job);
  }

  await refreshSubmissionRows();

  if (batchImportRunning.value) {
    batchExtractionStatusesLoading.value = false;

    return;
  }

  if (batchImportFinished.value) {
    await loadBatchExtractionStatusesFromItems();
  } else if (!batchImportRunning.value) {
    batchExtractionStatusesLoading.value = false;
  }
}

function applyBatchStateFromJob(job: BulkPosterSubmissionJob) {
  const summary = job.submissionSummary as BulkImportSubmissionSummary | null;
  batchImportFinished.value =
    job.status === "processing" ||
    job.status === "completed" ||
    job.status === "failed";

  rebuildBatchItemsFromJobAndStaged(summary);
}

// ---------------------------------------------------------------------------
// Step save handlers: validate and save a step before the wizard leaves it
// forward. Return false to stay on the step.
// ---------------------------------------------------------------------------

async function saveUploadStep(): Promise<boolean> {
  if (posterUploadRunning.value || batchNameSaving.value) return false;

  if (
    !(await validateStepForm(batchNameFormRef.value, importNameValid.value))
  ) {
    return false;
  }

  if (posterStorageListLoading.value) {
    toast.add({
      title: "Loading posters",
      description: "Wait until this batch's poster files have loaded.",
      color: "neutral",
    });

    return false;
  }

  if (stagedPosters.value.length === 0) {
    toast.add({
      title: "Add poster files",
      description: "Drop or select at least one poster file before continuing.",
      color: "warning",
    });

    return false;
  }

  await handOverSheets();
  await posterSheetRef.value?.settle();
  if (posterSheetRef.value?.holdMessage()) return false;

  // Save a renamed batch.
  try {
    await persistSetupJob();
  } catch (error) {
    toast.add({
      title: "Could not save batch name",
      description: fetchErrorDescription(error) ?? "Please try again.",
      color: "error",
    });

    return false;
  }

  return true;
}

async function saveConferenceStep(): Promise<boolean> {
  const valid = await validateStepForm(
    conferenceFormRef.value,
    conferenceFormSchema.safeParse(conferenceForm).success,
  );
  if (!valid) {
    if (bulkImportConferenceYearMismatch(conferenceForm)) {
      toast.add({
        title: "Conference dates don't match the year",
        description:
          "The conference date range (specifically the start date) must match the selected conference year.",
        color: "warning",
      });
    }

    return false;
  }

  const conference = bulkImportConferenceFromForm(conferenceForm);
  if (!conference || !jobId.value) return true;

  let previous: BulkImportSubmissionSummary | undefined;
  try {
    previous = await mergeJobSubmissionSummary({ conference });
  } catch (error) {
    toast.add({
      title: "Could not save conference information",
      description:
        fetchErrorDescription(error) ?? "Try again before continuing.",
      color: "error",
    });

    return false;
  }

  // Posters already extracted pick up the changed conference.
  if (
    batchMetadataApplyPending.value ||
    JSON.stringify(previous?.conference) !== JSON.stringify(conference)
  ) {
    await reapplyBatchMetadataAfterEdit();
  }

  return true;
}

async function saveLicenseStep(): Promise<boolean> {
  if (
    !(await validateStepForm(licenseFormRef.value, licenseStepComplete.value))
  ) {
    return false;
  }

  const license = uniformLicense.value.trim();
  if (!license || !jobId.value) return true;

  let previous: BulkImportSubmissionSummary | undefined;
  try {
    previous = await mergeJobSubmissionSummary({ uniformLicense: license });
  } catch (error) {
    toast.add({
      title: "Could not save license",
      description:
        fetchErrorDescription(error) ?? "Try again before continuing.",
      color: "error",
    });

    return false;
  }

  // Posters already extracted pick up the changed license.
  if (
    batchMetadataApplyPending.value ||
    previous?.uniformLicense?.trim() !== license
  ) {
    await reapplyBatchMetadataAfterEdit();
  }

  return true;
}

/**
 * Leaving extraction: start it if anything is still unsubmitted, and ask
 * before dropping posters that failed (the confirm modal continues on).
 */
function saveSubmitStep(): boolean {
  if (hasUnsubmittedStagedPosters.value || !batchImportFinished.value) {
    if (extractionAccuracyConfirmed.value) {
      void startImport();
    } else {
      toast.add({
        title: "Confirm before extracting",
        description:
          "Check the box confirming you will review the extracted data, then start extraction.",
        color: "warning",
      });
    }

    return false;
  }
  if (batchExtractionsInProgress.value) return false;
  if (jobId.value && batchFailedCount.value > 0) {
    discardFailedConfirmOpen.value = true;

    return false;
  }

  return true;
}

const continueToReviewSaving = ref(false);

/** Confirmed in the modal: drop failed posters, then continue. */
async function discardFailedAndContinue() {
  if (!jobId.value || continueToReviewSaving.value) return;

  continueToReviewSaving.value = true;
  try {
    const result = await discardFailedBulkExtractions(jobId.value);
    stagedPosters.value = result.job.stagedPosters ?? [];
    applyBatchStateFromJob(result.job);
    discardFailedConfirmOpen.value = false;
    if (result.removedCount > 0) {
      toast.add({
        title: "Removed failed posters",
        description:
          result.removedCount === 1
            ? `${result.removedFileNames[0] ?? "One poster"} was removed from this batch.`
            : `${result.removedCount} poster(s) that failed extraction were removed from this batch.`,
        color: "neutral",
      });
    }
  } catch (error) {
    toast.add({
      title: "Could not remove failed posters",
      description:
        fetchErrorDescription(error) ??
        "Try again or retry failed extractions before continuing.",
      color: "error",
    });

    return;
  } finally {
    continueToReviewSaving.value = false;
  }

  await continueStep();
}

const metadataGridStepRef = ref<{
  saveIfDirty: () => Promise<boolean>;
  prepareStepTransition: () => Promise<boolean>;
  dirty: boolean;
  saving: boolean;
} | null>(null);
const metadataReviewRef = ref<{
  previewValidationLines: () => string[];
  previewValidationGroups: () => PreviewValidationGroup[];
} | null>(null);
const previewValidationModalOpen = ref(false);

/** Invalid posters grouped with all their issues (same layout as the grid modal). */
const previewValidationGroups = computed(
  () => metadataReviewRef.value?.previewValidationGroups() ?? [],
);

/** Toast when no poster has finished extraction; true when some have. */
function requireCompletedExtractions(): boolean {
  if (batchHasCompletedExtractions.value) return true;

  toast.add({
    title: "No extracted posters",
    description:
      "No posters in this batch have finished extraction. Go back to the AI poster extraction step.",
    color: "warning",
  });

  return false;
}

async function saveReviewStep(): Promise<boolean> {
  if (!requireCompletedExtractions()) return false;

  return (await metadataGridStepRef.value?.prepareStepTransition()) ?? true;
}

function savePreviewStep(): boolean {
  if (!requireCompletedExtractions()) return false;

  if (bulkMetadataValidation.value.pending) {
    toast.add({
      title: "Checking metadata",
      description: "Wait until every poster has finished loading.",
      color: "neutral",
    });

    return false;
  }

  if (!bulkMetadataValidation.value.allValid) {
    previewValidationModalOpen.value = true;

    return false;
  }

  return true;
}

// ---------------------------------------------------------------------------
// Step guards: stop a step opening (via Continue, Back or the stepper) when
// it would show stale or incomplete data.
// ---------------------------------------------------------------------------

/** Steps after extraction need every staged poster extracted first. */
function requireExtractedPosters(): BulkImportStepBlock | null {
  if (!hasUnsubmittedStagedPosters.value) return null;

  return {
    title: "Extract new posters first",
    description:
      "You added poster files after the last extraction run. Open the AI poster extraction step to process them.",
    openInstead: "submit",
  };
}

// Order comes from BULK_IMPORT_WIZARD_STEPS; nothing here names a neighbour.
defineStepHandlers({
  upload: {
    isComplete: () => setupSaved.value && uploadStepComplete.value,
    open: async () => {
      stopBatchExtractionPolling();
      await refreshStagedPostersFromStorage();
    },
    save: saveUploadStep,
  },
  conference: {
    isComplete: () => conferenceStepComplete.value,
    open: stopBatchExtractionPolling,
    save: saveConferenceStep,
  },
  license: {
    isComplete: () => licenseStepComplete.value,
    open: stopBatchExtractionPolling,
    save: saveLicenseStep,
  },
  submit: {
    isComplete: () => canProceedFromReview.value,
    open: enterSubmitStep,
    save: saveSubmitStep,
  },
  review: {
    isComplete: () => batchImportFinished.value,
    guard: () =>
      requireExtractedPosters() ??
      (batchImportFinished.value && batchExtractionsInProgress.value
        ? batchStoppedCount.value > 0
          ? {
              title: "Extraction is paused",
              description:
                "Resume extraction on the AI Poster Extraction step before opening Review Posters.",
            }
          : {
              title: "Extraction still in progress",
              description:
                "Wait until every poster has finished or failed before opening Review Posters.",
            }
        : null),
    open: syncSubmitStepBatchProgress,
    save: saveReviewStep,
  },
  preview: {
    isComplete: () => batchHasCompletedExtractions.value,
    guard: requireExtractedPosters,
    open: async () => {
      metadataRefreshKey.value += 1;
      await syncSubmitStepBatchProgress();
    },
    save: savePreviewStep,
  },
  publish: {
    isComplete: () => canContinueFromPreviewStep.value,
    guard: () =>
      requireExtractedPosters() ??
      (canContinueFromPreviewStep.value
        ? null
        : {
            title: "Complete poster previews first",
            description:
              "Open the poster previews step and fix required metadata on every poster.",
          }),
    open: syncSubmitStepBatchProgress,
  },
});

async function startImport() {
  if (batchImportRunning.value) return;
  if (batchImportFinished.value && !hasUnsubmittedStagedPosters.value) return;

  if (!hasUnsubmittedStagedPosters.value && stagedPosters.value.length === 0) {
    toast.add({
      title: "Nothing to import",
      description: "Add at least one poster file before submitting.",
      color: "warning",
    });

    return;
  }

  if (!hasUnsubmittedStagedPosters.value) {
    toast.add({
      title: "Nothing new to submit",
      description: "Every staged file already has an extraction job.",
      color: "info",
    });

    return;
  }

  if (!canProceedFromReview.value) {
    toast.add({
      title: "Fix submission issues",
      description: "Resolve license or file issues before submitting.",
      color: "warning",
    });

    return;
  }

  if (batchItems.value.length === 0 && stagedPosters.value.length === 0) {
    toast.add({
      title: "Nothing to import",
      description: "Fix submission issues before submitting.",
      color: "warning",
    });

    return;
  }

  if (!jobId.value) {
    toast.add({
      title: "Save your batch first",
      description:
        "Complete the name step so this import is saved before submitting.",
      color: "warning",
    });

    return;
  }

  batchImportRunning.value = true;

  try {
    await syncBulkStagedPostersFromStorage(jobId.value);
    const jobAfterSync = await getBulkPosterSubmissionJob(jobId.value);
    stagedPosters.value = jobAfterSync.stagedPosters ?? [];
    rebuildBatchItemsFromJobAndStaged(
      jobAfterSync.submissionSummary as BulkImportSubmissionSummary | null,
    );

    if (!hasUnsubmittedStagedPosters.value) {
      toast.add({
        title: "Nothing new to submit",
        description: "Every staged file already has an extraction job.",
        color: "info",
      });

      return;
    }

    const result = await submitBulkPosterSubmissionJob(jobId.value);
    batchImportFinished.value = true;
    batchExtractionStatusesLoading.value = true;
    rebuildBatchItemsFromJobAndStaged(
      result.job.submissionSummary as BulkImportSubmissionSummary | null,
    );
    await loadBatchExtractionStatusesFromItems();
    const addedCount = result.posters.length;
    toast.add({
      title: addedCount > 0 ? "Posters submitted" : "Nothing new to submit",
      description:
        addedCount > 0
          ? `Created extraction jobs for ${addedCount} poster(s).`
          : "Every staged file already has an extraction job.",
      color: addedCount > 0 ? "success" : "info",
    });
  } catch (error) {
    batchItems.value = [];
    toast.add({
      title: "Could not submit batch",
      description:
        fetchErrorDescription(error) ??
        "Try again. If the problem persists, contact support.",
      color: "error",
    });
  } finally {
    batchImportRunning.value = false;
  }
}
</script>

<template>
  <UCard class="flex flex-col" :ui="{ header: 'overflow-visible' }">
    <template #header>
      <div class="flex flex-col gap-4 overflow-visible">
        <div class="flex items-center justify-between gap-3">
          <h2 class="min-w-0 truncate text-lg font-semibold">
            {{ headerTitle }}
          </h2>

          <UButton
            to="/dashboard"
            color="neutral"
            variant="outline"
            size="sm"
            icon="i-lucide-arrow-left"
            label="Exit to dashboard"
            class="shrink-0"
          />
        </div>

        <nav
          aria-label="Bulk import progress"
          class="relative min-w-0 overflow-visible"
        >
          <ol
            ref="stepperScrollRef"
            class="flex [scrollbar-width:thin] flex-row items-stretch gap-2 overflow-x-auto overflow-y-visible overscroll-x-contain scroll-smooth px-0.5 py-1.5 pb-2"
          >
            <li
              v-for="(step, index) in wizardSteps"
              :key="step.id"
              :ref="(el) => setStepItemEl(el, index)"
              class="min-w-[10rem] flex-1"
            >
              <button
                type="button"
                class="hover:bg-muted/40 flex h-full w-full items-center gap-2 rounded-lg p-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                :class="
                  stepShownActive(step.id)
                    ? 'bg-muted/30 ring-primary/30 ring-1 ring-inset'
                    : ''
                "
                :aria-current="stepShownActive(step.id) ? 'step' : undefined"
                :disabled="!canGoToStep(step.id)"
                @click="openStep(step.id)"
              >
                <span
                  class="flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold"
                  :class="
                    stepShownActive(step.id)
                      ? 'bg-primary text-inverted'
                      : stepShownDone(step.id)
                        ? 'bg-success/15 text-success'
                        : 'bg-muted text-muted'
                  "
                >
                  <UIcon
                    v-if="stepShownDone(step.id) && !stepShownActive(step.id)"
                    name="i-lucide-check"
                    class="size-4"
                  />

                  <span v-else>{{ index + 1 }}</span>
                </span>

                <div class="min-w-0">
                  <p
                    class="text-sm leading-tight font-medium"
                    :class="
                      stepShownActive(step.id)
                        ? 'text-highlighted'
                        : 'text-muted'
                    "
                  >
                    {{ step.label }}
                  </p>
                </div>
              </button>
            </li>
          </ol>
        </nav>
      </div>
    </template>

    <div class="flex flex-col gap-8">
      <div
        v-if="wizardResumePending"
        class="flex items-center justify-center py-16"
        aria-live="polite"
        aria-busy="true"
        aria-label="Loading"
      >
        <UIcon
          name="i-lucide-loader-circle"
          class="text-primary size-10 animate-spin"
        />
      </div>

      <template v-else-if="currentStep === 'upload'">
        <div class="space-y-4">
          <UAlert
            v-if="releaseResetNotice"
            color="info"
            variant="subtle"
            icon="i-lucide-sparkles"
            title="Posters.science has been updated"
            description="We've brought you back to the first step to see what's new. Your progress is saved."
            close
            @update:open="releaseResetNotice = false"
          />

          <div>
            <h3 class="text-base font-semibold">
              Step {{ currentStepNumber }}: Posters
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{
                worksheetEnabled
                  ? "Add every poster in this batch. Add your conference worksheet too if you have one, and we fill in titles, authors and abstracts from it."
                  : currentStepTask
              }}
            </p>
          </div>

          <UForm
            ref="batchNameFormRef"
            :schema="batchNameFormSchema"
            :state="batchNameFormState"
            @submit.prevent
          >
            <UFormField
              label="Batch name"
              name="importName"
              required
              :hint="`${BULK_IMPORT_NAME_MIN_LENGTH}–${BULK_IMPORT_NAME_MAX_LENGTH} characters`"
            >
              <UInput
                v-model="batchNameFormState.importName"
                placeholder="e.g. Posters from the 2026 International Research Conference"
                :maxlength="BULK_IMPORT_NAME_MAX_LENGTH"
                autocomplete="off"
                class="w-full"
              />
            </UFormField>
          </UForm>

          <div
            :class="
              worksheetEnabled
                ? 'space-y-4'
                : 'space-y-4 rounded-lg border border-gray-200 p-4 dark:border-gray-800'
            "
          >
            <UiFileUpload
              ref="posterFileUploadRef"
              hide-file-list
              multiple
              enable-directory-picker
              :compact="worksheetEnabled"
              :title="
                worksheetEnabled
                  ? 'Drop posters and your worksheet here'
                  : 'Upload all posters for this batch'
              "
              :description="
                worksheetEnabled
                  ? `Posters: ${ALLOWED_POSTER_FILE_LABEL}, up to ${MAX_POSTER_FILE_SIZE_LABEL} each. Worksheet (optional): the spreadsheet export from your conference platform. Folders and archives are unpacked and sorted for you.`
                  : 'Drag and drop poster files, a folder, or an archive (ZIP, 7z, RAR, TAR) here, or click to browse.'
              "
              :accept="
                worksheetEnabled
                  ? `${BULK_POSTER_UPLOAD_ACCEPT},${SHEET_ACCEPT}`
                  : BULK_POSTER_UPLOAD_ACCEPT
              "
              :validate-file="validatePosterUploadFile"
              :resolve-dropped-files="readBulkPosterUploadDataTransfer"
              :hint="
                worksheetEnabled
                  ? 'Files upload as soon as you add them.'
                  : `${POSTER_ONLY_HINT}. Files upload as soon as you add them.`
              "
              @on-change="onPosterFilesSelected"
              @on-reject="onPosterFilesRejected"
            >
              <UiFileUploadGrid />

              <template v-if="worksheetEnabled" #footer>
                <div
                  v-if="worksheetEnabled"
                  class="border-default text-muted mt-3 flex flex-wrap items-center justify-center gap-2 border-t pt-3 text-xs"
                  @click.stop
                >
                  <UIcon
                    name="i-lucide-file-spreadsheet"
                    class="size-4 shrink-0"
                  />

                  <span>We read worksheets from EasyChair and Curious.</span>

                  <UButton
                    variant="link"
                    size="xs"
                    class="whitespace-normal"
                    label="See supported worksheets and what they need"
                    @click="supportedWorksheetsOpen = true"
                  />
                </div>
              </template>
            </UiFileUpload>

            <div
              :class="
                worksheetEnabled
                  ? 'border-default divide-default divide-y overflow-hidden rounded-lg border'
                  : ''
              "
            >
              <UCollapsible
                v-model:open="postersOpen"
                :disabled="!worksheetEnabled"
                :unmount-on-hide="false"
              >
                <button
                  v-if="worksheetEnabled"
                  type="button"
                  class="flex w-full items-center gap-3 p-4 text-left sm:px-5"
                >
                  <UIcon
                    :name="
                      posterAttention
                        ? 'i-lucide-upload'
                        : 'i-lucide-circle-check'
                    "
                    class="size-5 shrink-0"
                    :class="posterAttention ? 'text-muted' : 'text-success'"
                  />

                  <span class="min-w-0 flex-1">
                    <span class="flex items-center gap-2 text-sm font-semibold"
                      >Posters
                      <UBadge
                        color="neutral"
                        variant="subtle"
                        size="sm"
                        :label="String(posterListRows.length)"
                    /></span>

                    <span class="text-muted mt-1 block text-sm">{{
                      posterSectionSummary
                    }}</span>
                  </span>

                  <span
                    class="text-muted flex shrink-0 items-center gap-1 text-xs"
                    >{{ postersOpen ? "Hide" : "Show"
                    }}<UIcon
                      :name="
                        postersOpen
                          ? 'i-lucide-chevron-up'
                          : 'i-lucide-chevron-down'
                      "
                      class="size-4"
                  /></span>
                </button>

                <template #content>
                  <div
                    :class="
                      worksheetEnabled
                        ? 'space-y-3 px-4 pb-5 sm:px-5'
                        : 'space-y-4'
                    "
                  >
                    <div
                      v-if="posterUploadProgressVisible"
                      class="space-y-1.5"
                      aria-live="polite"
                      aria-busy="true"
                    >
                      <div
                        class="flex items-center justify-between gap-2 text-sm"
                      >
                        <span class="text-muted">Uploading posters</span>

                        <span class="font-medium tabular-nums">
                          {{ posterUploadProgressLabel }}
                          ·
                          {{ posterUploadOverallPercent }}%
                        </span>
                      </div>

                      <UProgress
                        :model-value="posterUploadOverallPercent"
                        size="sm"
                      />
                    </div>

                    <div
                      v-if="
                        posterStorageListLoading || posterListRows.length > 0
                      "
                      class="space-y-2"
                    >
                      <div
                        v-if="posterStorageListLoading"
                        class="flex flex-col items-center justify-center gap-2 py-10"
                        aria-live="polite"
                        aria-busy="true"
                      >
                        <UIcon
                          name="i-lucide-loader-circle"
                          class="text-primary size-8 animate-spin"
                        />

                        <p class="text-muted text-sm">Loading poster files…</p>
                      </div>

                      <template v-else>
                        <div
                          class="flex flex-wrap items-center justify-between gap-2"
                        >
                          <p class="text-sm font-medium">
                            {{ stagedPosters.length }} poster(s) added to this
                            import
                          </p>

                          <UButton
                            v-if="stagedPosters.length > 0"
                            color="neutral"
                            variant="outline"
                            size="xs"
                            icon="i-lucide-trash-2"
                            label="Delete all"
                            :disabled="
                              !jobId ||
                              posterUploadRunning ||
                              stagedPosterDeletingPaths.size > 0 ||
                              deleteAllPostersLoading
                            "
                            :loading="deleteAllPostersLoading"
                            @click="deleteAllPostersModalOpen = true"
                          />
                        </div>

                        <ul
                          v-if="posterListRows.length > 0"
                          class="border-default divide-default max-h-[320px] divide-y overflow-y-auto rounded-md border"
                        >
                          <li
                            v-for="row in posterListRows"
                            :key="row.id"
                            class="flex items-center justify-between gap-2 px-3 py-1.5 text-sm"
                          >
                            <span
                              class="min-w-0 truncate"
                              :title="row.fileName"
                            >
                              {{ row.fileName }}
                            </span>

                            <div class="flex shrink-0 items-center gap-1">
                              <UBadge
                                v-if="row.status !== 'stored'"
                                :color="
                                  row.status === 'uploading' ? 'info' : 'error'
                                "
                                variant="soft"
                                size="md"
                              >
                                {{
                                  row.status === "uploading"
                                    ? "Uploading…"
                                    : (row.error ?? "Failed")
                                }}
                              </UBadge>

                              <UButton
                                v-if="row.filePath"
                                color="neutral"
                                variant="ghost"
                                size="xs"
                                icon="i-lucide-trash-2"
                                aria-label="Remove from storage"
                                :disabled="
                                  !jobId ||
                                  posterUploadRunning ||
                                  deleteAllPostersLoading
                                "
                                @click="removeStagedPosterByPath(row.filePath)"
                              />
                            </div>
                          </li>
                        </ul>
                      </template>
                    </div>
                  </div>
                </template>
              </UCollapsible>

              <BulkPosterSheetMapping
                v-if="featureFlags?.poster_sheet_mapping && jobId"
                ref="posterSheetRef"
                :bulk-job-id="jobId"
                :poster-file-names="posterSheetFileNames"
                :posters-uploading="posterUploadRunning"
                @supported="supportedWorksheetsOpen = true"
              />
            </div>
          </div>

          <BulkSupportedWorksheets
            v-if="worksheetEnabled"
            v-model:open="supportedWorksheetsOpen"
            @send="openWorksheetSendForm"
          />
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            to="/dashboard"
          />

          <p
            v-if="worksheetEnabled"
            class="order-first flex w-full min-w-0 items-start gap-1.5 text-sm sm:order-none sm:w-auto sm:flex-1 sm:items-center sm:justify-end"
            :class="
              uploadFooterSummary.tone === 'warning'
                ? 'text-warning'
                : 'text-muted'
            "
            aria-live="polite"
          >
            <UIcon
              v-if="uploadFooterSummary.tone === 'warning'"
              name="i-lucide-triangle-alert"
              class="size-4 shrink-0"
            />
            {{ uploadFooterSummary.text }}
          </p>

          <UButton
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            label="Save and Continue"
            :loading="
              posterUploadRunning || batchNameSaving || stepTransitionPending
            "
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'conference'">
        <div class="space-y-4">
          <div>
            <h3 class="text-base font-semibold">
              Step {{ currentStepNumber }}: Conference Information
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ currentStepTask }}
            </p>
          </div>

          <UForm
            ref="conferenceFormRef"
            :schema="conferenceFormSchema"
            :state="conferenceForm"
            class="space-y-4"
            @submit.prevent
          >
            <UFormField
              label="Conference name"
              name="conferenceName"
              description="The full official name, as shown on the conference website."
              required
            >
              <UInput
                v-model="conferenceForm.conferenceName"
                placeholder="e.g., Association for Research in Vision and Ophthalmology Annual Meeting"
                class="w-full"
              />
            </UFormField>

            <UFormField
              label="Conference acronym"
              name="conferenceAcronym"
              description="The abbreviation for the conference, without the year."
            >
              <UInput
                v-model="conferenceForm.conferenceAcronym"
                placeholder="e.g., ARVO"
                class="w-full"
              />
            </UFormField>

            <UFormField
              label="Conference series"
              name="conferenceSeries"
              description="The recurring event without the year, such as ARVO Annual Meeting."
            >
              <UInput
                v-model="conferenceForm.conferenceSeries"
                placeholder="e.g., ARVO Annual Meeting"
                class="w-full"
              />
            </UFormField>

            <UFormField label="Conference year" name="conferenceYear" required>
              <USelect
                v-model="conferenceForm.conferenceYear"
                class="w-full"
                :items="conferenceYearOptions"
                placeholder="Select a year"
              />
            </UFormField>

            <UFormField
              label="Conference dates"
              name="conferenceStartDate"
              description="The first and last day of the conference."
            >
              <DateRangePicker
                v-model="conferenceDateRange"
                label="Conference dates"
                variant="subtle"
                placeholder="Pick a date range"
                :min-value="conferenceYearStart"
                :default-placeholder="conferenceYearStart"
                clearable
                class="w-full"
              />
            </UFormField>

            <UFormField
              label="Conference location"
              name="conferenceLocation"
              description="City, state or region, and country. Use “Online” for a virtual conference."
            >
              <UInput
                v-model="conferenceForm.conferenceLocation"
                placeholder="e.g., Seattle, WA, USA"
                class="w-full"
              />
            </UFormField>

            <UFormField label="Conference website" name="conferenceUri">
              <UInput
                v-model="conferenceForm.conferenceUri"
                type="url"
                placeholder="https://www.arvo.org/annual-meeting"
                class="w-full"
              />
            </UFormField>

            <UFormField
              label="Conference identifier"
              name="conferenceIdentifier"
              description="A persistent ID for the conference itself, such as a DOI or a Wikidata link. Most conferences do not have one, so leave blank if unsure."
            >
              <UInput
                v-model="conferenceForm.conferenceIdentifier"
                placeholder="e.g., https://www.wikidata.org/wiki/Q…"
                class="w-full"
              />
            </UFormField>

            <template v-if="showConferenceIdentifierDetails">
              <UFormField
                label="Conference identifier type"
                name="conferenceIdentifierType"
                description="The kind of ID entered above."
              >
                <USelectMenu
                  v-model="conferenceForm.conferenceIdentifierType"
                  :items="conferenceIdentifierTypeOptions"
                  value-key="value"
                  searchable
                  placeholder="Select identifier type"
                  class="w-full"
                />
              </UFormField>

              <UFormField
                label="Conference schema URI"
                name="conferenceSchemaUri"
                description="The web address of the ID's system, if it has one, such as https://www.wikidata.org."
              >
                <UInput
                  v-model="conferenceForm.conferenceSchemaUri"
                  type="url"
                  placeholder="https://"
                  class="w-full"
                />
              </UFormField>
            </template>
          </UForm>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="backStep()"
          />

          <UButton
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            label="Save and Continue"
            :loading="stepTransitionPending"
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'license'">
        <div class="space-y-4">
          <div>
            <h3 class="text-base font-semibold">
              Step {{ currentStepNumber }}: License Information
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ currentStepTask }}
            </p>

            <p class="text-muted mt-2 text-sm">
              Not sure which license to pick? Compare common licenses at
              <ULink
                to="https://choosealicense.com/"
                target="_blank"
                rel="noopener noreferrer"
                class="text-primary font-medium hover:underline"
              >
                choosealicense.com</ULink
              >.
            </p>
          </div>

          <UForm
            ref="licenseFormRef"
            :schema="licenseFormSchema"
            :state="licenseFormState"
            @submit.prevent
          >
            <UFormField
              label="License for all posters"
              name="uniformLicense"
              required
            >
              <USelectMenu
                v-model="licenseFormState.uniformLicense"
                :items="uniformLicenseSelectItems"
                value-key="value"
                searchable
                :search-input="{
                  placeholder: 'Search licenses…',
                  icon: 'i-lucide-search',
                }"
                placeholder="Choose a license…"
                class="w-full"
                :virtualize="true"
              >
                <!-- Opens the license page without selecting the option. -->
                <template #item-trailing="{ item }">
                  <a
                    v-if="typeof item === 'object' && item.url"
                    :href="item.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-muted hover:text-primary ms-auto flex shrink-0 items-center gap-1 rounded px-1 py-0.5 text-xs font-medium whitespace-nowrap hover:underline"
                    :aria-label="`View the ${item.label} license (opens in a new tab)`"
                    @click.stop
                    @pointerdown.stop
                    @pointerup.stop
                  >
                    View license
                    <UIcon name="i-lucide-external-link" class="size-3.5" />
                  </a>
                </template>
              </USelectMenu>
            </UFormField>
          </UForm>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="backStep()"
          />

          <UButton
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            label="Save and Continue"
            :loading="stepTransitionPending"
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'submit'">
        <div class="space-y-4">
          <div>
            <h3 class="text-base font-semibold">
              Step {{ currentStepNumber }}: AI Poster Extraction
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ submitStepIntro }}
            </p>

            <p
              v-if="
                completionEmailAddress &&
                batchImportFinished &&
                batchExtractionsInProgress
              "
              class="text-muted mt-2 flex items-start gap-1.5 text-sm"
            >
              <UIcon name="i-lucide-mail" class="mt-0.5 size-4 shrink-0" />

              <span>
                We'll email you at
                <span class="text-highlighted font-medium">{{
                  completionEmailAddress
                }}</span>
                once extraction is complete.
              </span>
            </p>
          </div>

          <UAlert
            color="neutral"
            variant="soft"
            icon="i-lucide-shield-check"
            title="Your posters stay private"
            description="Extraction uses an open model that runs on our own server. Your poster files and extracted data are not remembered by the model and are never used to train or improve it."
          />

          <div
            v-if="
              batchExtractionStatusesLoading ||
              batchImportRunning ||
              (batchImportFinished &&
                !batchExtractionStatusesFetched &&
                batchItems.some((item) => item.extractionJobId))
            "
            class="flex flex-col items-center justify-center gap-3 py-12"
            aria-live="polite"
            aria-busy="true"
            aria-label="Loading"
          >
            <UIcon
              name="i-lucide-loader-circle"
              class="text-primary size-10 animate-spin"
            />

            <p v-if="batchImportRunning" class="text-muted text-sm">
              Starting metadata extraction for your posters…
            </p>
          </div>

          <div v-else-if="submitStepAwaitingStart" class="space-y-4">
            <UCheckbox
              v-model="extractionAccuracyConfirmed"
              label="I understand that due to the nature and unstructured variability of conference posters, there may be minor defects in the extraction of my posters, and it is my responsibility to review them after extraction."
            />

            <div class="flex flex-wrap items-center gap-3">
              <UButton
                color="primary"
                icon="i-lucide-sparkles"
                label="Start extraction"
                :disabled="
                  !extractionAccuracyConfirmed ||
                  !canProceedFromReview ||
                  submissionLoading
                "
                :loading="batchImportRunning"
                @click="startExtractionAfterConfirm"
              />

              <span class="text-muted flex items-center gap-1 text-sm">
                <UIcon name="i-lucide-chart-bar" class="size-4 shrink-0" />

                <ULink
                  to="https://docs.posters.science/docs/extraction.html#accuracy"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="text-primary font-medium hover:underline"
                >
                  Learn more about extraction accuracy
                </ULink>
              </span>
            </div>
          </div>

          <template
            v-else-if="
              batchImportFinished &&
              batchItems.some((item) => item.extractionJobId)
            "
          >
            <div v-if="batchItems.length > 0" class="space-y-2">
              <div class="flex items-center justify-between text-sm">
                <span class="text-muted">Overall progress</span>

                <span class="font-medium">{{ batchProgress }}%</span>
              </div>

              <UProgress :model-value="batchProgress" size="sm" />
            </div>

            <div
              v-if="batchQueuedCount > 0"
              class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-100 p-3 dark:border-gray-800"
            >
              <p class="text-muted text-sm">
                You can pause extraction at any time and resume it later.
              </p>

              <UButton
                size="sm"
                color="neutral"
                variant="outline"
                icon="i-lucide-pause"
                label="Pause extraction"
                :loading="stopExtractionLoading"
                @click="pauseBatchExtraction"
              />
            </div>

            <div
              v-else-if="batchStoppedCount > 0"
              class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-100 p-3 dark:border-gray-800"
            >
              <p class="text-muted text-sm">
                {{
                  batchStoppedCount === 1
                    ? "Extraction is paused for 1 poster."
                    : `Extraction is paused for ${batchStoppedCount} posters.`
                }}
              </p>

              <UButton
                size="sm"
                color="primary"
                icon="i-lucide-play"
                label="Resume extraction"
                :loading="resumeExtractionLoading"
                @click="resumeBatchExtraction"
              />
            </div>

            <div
              v-if="
                batchInProgressItems.length > 0 || batchFailedItems.length > 0
              "
              class="flex flex-col gap-4 lg:flex-row lg:items-start"
            >
              <div
                v-if="batchInProgressItems.length > 0"
                class="flex min-w-0 flex-1 flex-col gap-2"
              >
                <h4 class="text-sm font-semibold">Extraction progress</h4>

                <div
                  class="border-default max-h-[1000px] overflow-auto rounded-lg border"
                >
                  <UTable
                    :data="batchInProgressItems"
                    :columns="batchProgressColumns"
                  >
                    <template #batchProgressRow-header>
                      <div
                        class="flex w-full items-center justify-between gap-4 pe-1"
                      >
                        <span>Poster file</span>

                        <span class="text-muted font-medium">Progress</span>
                      </div>
                    </template>

                    <template #batchProgressRow-cell="{ row }">
                      <div
                        class="flex w-full items-center justify-between gap-4"
                      >
                        <span
                          class="line-clamp-2 min-w-0 flex-1 text-left text-sm font-medium"
                          :title="row.original.fileName"
                        >
                          {{ row.original.fileName }}
                        </span>

                        <UBadge
                          class="shrink-0"
                          :color="batchStatusColor(row.original.status)"
                          :variant="batchStatusVariant(row.original.status)"
                          size="md"
                          :icon="batchStatusIcon(row.original.status)"
                        >
                          {{ batchStatusLabel(row.original.status) }}
                        </UBadge>
                      </div>
                    </template>
                  </UTable>
                </div>
              </div>

              <div
                v-if="batchFailedItems.length > 0"
                class="flex min-w-0 flex-1 flex-col gap-2"
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h4 class="text-sm font-semibold">
                    Failed extractions ({{ batchFailedItems.length }})
                  </h4>

                  <UButton
                    size="sm"
                    color="neutral"
                    variant="outline"
                    icon="i-lucide-rotate-ccw"
                    label="Retry all failed"
                    :disabled="
                      !batchFailedItems.some((item) => item.extractionJobId)
                    "
                    :loading="batchRetryingAnyFailed"
                    @click="retryAllFailedBatchExtractions"
                  />
                </div>

                <div
                  class="border-default max-h-[1000px] overflow-auto rounded-lg border"
                >
                  <UTable
                    :data="batchFailedItems"
                    :columns="batchFailedColumns"
                  >
                    <template #fileName-cell="{ row }">
                      <span
                        class="line-clamp-2 max-w-md text-sm font-medium"
                        :title="row.original.fileName"
                      >
                        {{ row.original.fileName }}
                      </span>
                    </template>

                    <template #batchError-cell="{ row }">
                      <p
                        class="text-muted text-xs whitespace-pre-wrap"
                        :title="row.original.error ?? undefined"
                      >
                        {{
                          row.original.error?.trim() ||
                          "Extraction failed with no error message."
                        }}
                      </p>
                    </template>

                    <template #batchFailedActions-cell="{ row }">
                      <UButton
                        v-if="row.original.extractionJobId"
                        size="xs"
                        color="neutral"
                        variant="outline"
                        icon="i-lucide-rotate-ccw"
                        label="Retry"
                        :loading="isBatchExtractionRetrying(row.original)"
                        @click="retryBatchExtraction(row.original)"
                      />
                    </template>
                  </UTable>
                </div>
              </div>
            </div>
          </template>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            :disabled="batchImportRunning"
            @click="backStep()"
          />

          <UButton
            v-if="batchImportFinished && !submitStepAwaitingStart"
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            :label="submitStepContinueLabel"
            :disabled="
              batchImportRunning ||
              continueToReviewSaving ||
              batchExtractionsInProgress
            "
            :loading="batchImportRunning || continueToReviewSaving"
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'review'">
        <div class="space-y-4">
          <div>
            <h3 id="bulk-workbook-heading" class="text-base font-semibold">
              Step {{ currentStepNumber }}: Review Posters
            </h3>
          </div>

          <div class="space-y-4" aria-labelledby="bulk-workbook-heading">
            <BulkImportSpreadsheetStep
              ref="metadataGridStepRef"
              :bulk-job-id="jobId"
              :completed-poster-count="batchCompletedCount"
              @imported="onMetadataWorkbookImported"
              @poster-removed="onMetadataPosterRemoved"
            />
          </div>
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="backStep()"
          />

          <!-- Save draft and Discard live in the spreadsheet's own toolbar. -->
          <UButton
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            label="Save and Continue"
            :loading="stepTransitionPending"
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'preview'">
        <div class="space-y-4">
          <div>
            <h3
              id="bulk-poster-previews-heading"
              class="text-base font-semibold"
            >
              Step {{ currentStepNumber }}: Poster Previews
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ currentStepTask }}
            </p>
          </div>

          <BulkImportMetadataReview
            ref="metadataReviewRef"
            aria-labelledby="bulk-poster-previews-heading"
            :items="batchItems"
            :bulk-import-job-id="jobId"
            :metadata-refresh-key="metadataRefreshKey"
            :retrying-job-ids="batchRetryingJobIds"
            @retry="retryBatchExtraction"
            @validation-change="onBulkMetadataValidationChange"
          />
        </div>

        <div
          class="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="backStep()"
          />

          <UButton
            color="primary"
            icon="i-lucide-arrow-right"
            trailing
            label="Save and Continue"
            @click="continueStep()"
          />
        </div>
      </template>

      <template v-else-if="currentStep === 'publish'">
        <div class="space-y-4">
          <div>
            <h3 class="text-base font-semibold">
              Step {{ currentStepNumber }}: Submit
            </h3>

            <p class="text-muted mt-1 text-sm">
              {{ currentStepTask }}
            </p>
          </div>

          <BulkImportPublishStep
            :items="batchItems"
            :bulk-job-id="jobId"
            :uniform-license="uniformLicense"
          />
        </div>

        <div
          class="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-6 dark:border-gray-800"
        >
          <UButton
            color="neutral"
            variant="subtle"
            icon="i-lucide-arrow-left"
            label="Back"
            @click="backStep()"
          />
        </div>
      </template>
    </div>
  </UCard>

  <UModal
    v-model:open="discardFailedConfirmOpen"
    title="Remove failed posters?"
    class="max-w-md"
  >
    <template #body>
      <p class="text-sm">
        <template v-if="batchFailedCount === 1">
          One poster could not be extracted. Continuing will permanently remove
          it from this batch, including its stored file and draft record.
        </template>

        <template v-else>
          {{ batchFailedCount }} posters could not be extracted. Continuing will
          permanently remove them from this batch, including their stored files
          and draft records.
        </template>
      </p>

      <ul
        class="border-default divide-default mt-4 max-h-48 divide-y overflow-y-auto rounded-md border text-sm"
      >
        <li v-for="item in batchFailedItems" :key="item.id" class="px-3 py-2">
          <span class="font-medium">{{ item.fileName }}</span>

          <p
            v-if="item.error"
            class="text-muted mt-0.5 text-xs"
            :title="item.error"
          >
            {{ item.error }}
          </p>
        </li>
      </ul>

      <p class="text-muted mt-3 text-sm">
        To try again instead, cancel and click the Retry all failed button.
      </p>
    </template>

    <template #footer>
      <UButton
        color="neutral"
        variant="outline"
        label="Cancel"
        :disabled="continueToReviewSaving"
        @click="discardFailedConfirmOpen = false"
      />

      <UButton
        color="warning"
        label="Remove and continue"
        :loading="continueToReviewSaving"
        @click="discardFailedAndContinue"
      />
    </template>
  </UModal>

  <UModal
    v-model:open="deleteAllPostersModalOpen"
    title="Delete all staged posters?"
    description="This removes every poster file from storage for this bulk import."
    class="max-w-md"
  >
    <template #footer>
      <UButton
        color="neutral"
        variant="outline"
        label="Cancel"
        :disabled="deleteAllPostersLoading"
        @click="deleteAllPostersModalOpen = false"
      />

      <UButton
        color="error"
        label="Delete all"
        :loading="deleteAllPostersLoading"
        @click="removeAllStagedPosters"
      />
    </template>
  </UModal>

  <UModal
    v-model:open="duplicateReplaceModalOpen"
    :dismissible="false"
    title="File names already in this import"
    class="max-w-lg"
  >
    <template #body>
      <p class="text-muted text-sm">
        {{
          duplicateReplaceNames.length === 1
            ? "1 poster file matches a name already saved for this import."
            : `${duplicateReplaceNames.length} poster files match names already saved for this import.`
        }}
        Choose once for all of them. Other files in your selection will still
        upload.
      </p>

      <ul
        class="border-default divide-default mt-3 max-h-60 divide-y overflow-y-auto rounded-md border text-sm"
      >
        <li
          v-for="name in duplicateReplaceNames"
          :key="name"
          class="truncate px-3 py-2"
          :title="name"
        >
          {{ name }}
        </li>
      </ul>

      <p class="text-muted mt-3 text-sm">
        Replace all removes the saved copies and uploads your new files. Keep
        existing skips uploading these names only.
      </p>
    </template>

    <template #footer>
      <UButton
        color="neutral"
        variant="outline"
        label="Cancel upload"
        @click="resolveDuplicateReplace('cancel')"
      />

      <UButton
        color="neutral"
        variant="soft"
        :label="
          duplicateReplaceNames.length === 1
            ? 'Keep existing'
            : 'Keep all existing'
        "
        @click="resolveDuplicateReplace('skip')"
      />

      <UButton
        color="primary"
        :label="duplicateReplaceNames.length === 1 ? 'Replace' : 'Replace all'"
        @click="resolveDuplicateReplace('replace')"
      />
    </template>
  </UModal>

  <UModal
    v-model:open="previewValidationModalOpen"
    title="Fix metadata before publishing"
    class="max-w-xl"
  >
    <template #body>
      <p class="text-muted text-sm">
        Every poster must have its required metadata before you can continue to
        submit. Open a poster below to fix its issues.
      </p>

      <p class="text-muted mt-3 mb-2 text-xs">
        {{
          previewValidationGroups.length || bulkMetadataValidation.invalidCount
        }}
        poster{{
          (previewValidationGroups.length ||
            bulkMetadataValidation.invalidCount) === 1
            ? ""
            : "s"
        }}
        with issues
      </p>

      <div
        class="border-default max-h-[min(24rem,55vh)] overflow-y-auto overscroll-y-contain rounded-md border p-3"
        tabindex="0"
        role="region"
        aria-label="Posters with incomplete metadata"
      >
        <section
          v-for="group in previewValidationGroups"
          :key="group.posterId"
          class="border-default not-last:mb-3 not-last:border-b not-last:pb-3"
        >
          <div class="mb-1.5 flex items-center justify-between gap-2">
            <h4 class="flex min-w-0 items-center gap-2 text-sm font-semibold">
              <span class="truncate">{{ group.fileName }}</span>

              <UBadge
                color="error"
                variant="subtle"
                size="sm"
                :label="String(group.issues.length)"
              />
            </h4>

            <UButton
              size="xs"
              color="primary"
              variant="soft"
              trailing-icon="i-lucide-arrow-right"
              label="Edit poster"
              :to="group.editPath"
              class="shrink-0"
            />
          </div>

          <ul class="list-disc space-y-1 pl-4 text-sm">
            <li v-for="(issue, index) in group.issues" :key="index">
              {{ issue }}
            </li>
          </ul>
        </section>

        <p v-if="previewValidationGroups.length === 0" class="text-sm">
          {{
            bulkMetadataValidation.invalidCount === 1
              ? "One poster still needs required fields."
              : `${bulkMetadataValidation.invalidCount} posters still need required fields.`
          }}
        </p>
      </div>
    </template>

    <template #footer>
      <div class="flex justify-end">
        <UButton
          color="neutral"
          variant="outline"
          label="Close"
          @click="previewValidationModalOpen = false"
        />
      </div>
    </template>
  </UModal>
</template>
