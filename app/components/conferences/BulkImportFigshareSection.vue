<script setup lang="ts">
import { resolveDoiUrl } from "#shared/utils/doi";
import { FIGSHARE_LOCAL_LIVE_NOTICE } from "#shared/utils/maintenance";
import type {
  FigshareBulkFormStatus,
  FigshareBulkRow,
  FigshareBulkRowPatch,
} from "#shared/types/figsharePublishForm";
import FigshareAccountConnect from "~/components/share/FigshareAccountConnect.vue";
import FigshareItemChoices from "~/components/share/FigshareItemChoices.vue";
import CompletionEmailNotice from "~/components/share/CompletionEmailNotice.vue";
import { parseApiError } from "~/utils/apiError";
import { publishPosterViaFigshareStream } from "~/utils/figsharePublishStream";
import { sharePosterEditPath } from "~/utils/sharePaths";

// Publishing a whole bulk upload to Figshare: one license and one set of
// categories for every poster, sent one poster at a time. Uses the same
// account connection, choices and publish stream as the single poster form.
const props = defineProps<{
  jobId: string;
  rows: FigshareBulkRow[];
  /** Every poster in the batch is published (here or on Zenodo). */
  allPublished: boolean;
  /** Row statuses or the batch completion are still loading. */
  checking: boolean;
}>();

const emit = defineEmits<{
  patch: [itemId: string, patch: FigshareBulkRowPatch];
  /** A Publish all run ended, so the batch may be complete. */
  finished: [];
  /** The batch moved to another license (an SPDX id) from this section. */
  licenseChanged: [license: string];
}>();

const toast = useToast();

const {
  data: status,
  pending: statusPending,
  error: statusError,
  refresh: refreshStatus,
} = useFetch<FigshareBulkFormStatus>(
  () => `/api/bulk-poster-submissions/${props.jobId}/figshare`,
  { server: false },
);

const trackingData = computed(() => ({ bulkJobId: props.jobId }));

// One license and one set of categories for the whole batch.
const selectedLicenseId = ref<number | undefined>(undefined);
const selectedCategoryIds = ref<number[]>([]);

watch(
  status,
  (value) => {
    if (selectedLicenseId.value === undefined && value?.suggestedLicenseId) {
      selectedLicenseId.value = value.suggestedLicenseId;
    }
  },
  { immediate: true },
);

const batchLicense = computed(() => status.value?.batchLicense ?? null);

// The batch keeps one license. When the account offers nothing matching it,
// publishing waits until the organizer picks one of the account's licenses
// here (or changes it in the License step).
const licenseUnavailable = computed(
  () =>
    !!status.value?.connected &&
    !!status.value.licenses?.length &&
    !status.value.suggestedLicenseId,
);

// Fixed once a poster in the batch is published, so all of them match.
const licenseLocked = computed(() => !!status.value?.licenseLocked);

// Only licenses the posters' metadata can hold: Figshare's plain "GPL" names
// no version, so it has no SPDX id.
const batchLicenseOptions = computed(() =>
  (status.value?.licenses ?? []).filter(
    (license) =>
      license.spdxId || license.value === status.value?.suggestedLicenseId,
  ),
);

const licenseHelp = computed(() => {
  if (licenseLocked.value) {
    return "Applies to every poster in this upload. A poster here is already published, so the license can't change.";
  }

  return batchLicense.value
    ? `Applies to every poster in this upload (now ${batchLicense.value}). Changing it here changes every poster's license right away, including in poster.json and downloads.`
    : "Applies to every poster in this upload.";
});

const changingLicense = ref(false);

/**
 * Picking a license saves it as the batch license and on every poster at
 * once, so the License step, poster.json and downloads all show it.
 */
const licenseChoice = computed<number | undefined>({
  get: () => selectedLicenseId.value,
  set: (licenseId) => {
    if (licenseId === undefined || licenseId === selectedLicenseId.value) {
      return;
    }

    void changeBatchLicense(licenseId);
  },
});

async function changeBatchLicense(licenseId: number) {
  if (changingLicense.value || publishing.value || licenseLocked.value) return;

  changingLicense.value = true;

  try {
    const { license } = await $fetch<{ license: string }>(
      `/api/bulk-poster-submissions/${props.jobId}/figshare-license`,
      { method: "POST", body: { licenseId } },
    );

    selectedLicenseId.value = licenseId;
    emit("licenseChanged", license);
    await refreshStatus();
    toast.add({
      title: "License changed",
      description: `Every poster in this upload now uses ${license}.`,
      color: "success",
    });
  } catch (error) {
    toast.add({
      title: "Couldn't change the license",
      description:
        parseApiError(error).statusMessage || "Please try again in a moment.",
      color: "error",
    });
  } finally {
    changingLicense.value = false;
  }
}

const postersById = computed(
  () => new Map((status.value?.posters ?? []).map((p) => [p.posterId, p])),
);

const unpublishedRows = computed(() =>
  props.rows.filter(
    (row) => row.status !== "published" && row.status !== "skipped",
  ),
);

/** Posters still to publish whose metadata lacks something Figshare needs. */
const postersMissingDetails = computed(() =>
  unpublishedRows.value
    .map((row) => ({
      row,
      missing: postersById.value.get(row.posterId)?.missing ?? [],
    }))
    .filter((entry) => entry.missing.length > 0),
);

const anyUnderReview = computed(() =>
  unpublishedRows.value.some(
    (row) => postersById.value.get(row.posterId)?.figshare?.status === "review",
  ),
);

const showPublishControls = computed(
  () => !props.checking && !props.allPublished,
);

const publishing = ref(false);
const stoppedEarly = ref(false);
const draftsCreated = ref(0);

// A draft-only run's link to each private draft comes back with the run. After
// a reload, take it from the stored Figshare item instead. The server only
// sends it while the site makes private drafts.
watch(
  [postersById, () => props.rows],
  () => {
    if (publishing.value) return;

    for (const row of props.rows) {
      const privateUrl = postersById.value.get(row.posterId)?.figshare
        ?.privateUrl;

      if (
        privateUrl &&
        row.status === "ready" &&
        row.figshareDraftUrl !== privateUrl
      ) {
        emit("patch", row.itemId, { figshareDraftUrl: privateUrl });
      }
    }
  },
  { immediate: true },
);

const readyToPublish = computed(
  () =>
    !!status.value?.connected &&
    !status.value.optionsError &&
    !licenseUnavailable.value &&
    !changingLicense.value &&
    postersMissingDetails.value.length === 0 &&
    unpublishedRows.value.length > 0 &&
    !!selectedLicenseId.value &&
    selectedCategoryIds.value.length > 0,
);

async function publishAll() {
  const licenseId = selectedLicenseId.value;

  if (!readyToPublish.value || publishing.value || !licenseId) return;

  publishing.value = true;
  stoppedEarly.value = false;
  draftsCreated.value = 0;

  // The button said private drafts, so the run must not publish even if an
  // admin picked Live after this form loaded.
  const draftReason = status.value?.draftOnly
    ? (status.value.draftReason ?? "site")
    : null;
  let published = 0;

  window.umami?.track("figshare_bulk_publish_started", trackingData.value);

  // A copy, since patching a row to published drops it from unpublishedRows.
  const runRows = [...unpublishedRows.value];

  for (const [index, row] of runRows.entries()) {
    emit("patch", row.itemId, { status: "publishing", error: undefined });

    const result = await publishPosterViaFigshareStream({
      posterId: row.posterId,
      licenseId,
      categoryIds: selectedCategoryIds.value,
      draftReason,
      bulkRun: {
        jobId: props.jobId,
        remaining: runRows.length - index - 1,
        first: index === 0,
      },
    });

    if (!result.success) {
      emit("patch", row.itemId, { status: "failed", error: result.error });
      stoppedEarly.value = true;
      window.umami?.track("figshare_bulk_publish_error", trackingData.value);
      break;
    }

    const data = result.data;

    // A private draft or an item waiting for the institution's review leaves
    // the poster unpublished.
    if (data.draftOnly) {
      draftsCreated.value += 1;
      emit("patch", row.itemId, {
        status: "ready",
        figshareDraftUrl: data.privateUrl,
        figshareDraft: true,
      });
      continue;
    }

    if (data.underReview) {
      emit("patch", row.itemId, {
        status: "ready",
        figshareUnderReview: true,
      });
      continue;
    }

    published += 1;
    emit("patch", row.itemId, {
      status: "published",
      repository: "figshare",
      recordUrl: data.doi ? resolveDoiUrl(data.doi) : data.url,
      doi: data.doi,
      figshareDraftUrl: undefined,
      figshareUnderReview: false,
    });
  }

  publishing.value = false;

  if (draftsCreated.value > 0) {
    window.umami?.track("figshare_bulk_drafts_created", trackingData.value);
  }

  if (published > 0) {
    window.umami?.track("figshare_bulk_publish_completed", trackingData.value);
  }

  if (stoppedEarly.value && published > 0) {
    toast.add({
      title: "Partially published",
      description: `${published} published on Figshare. Fix the failed poster and run again for the rest.`,
      color: "warning",
    });
  }

  // Picks up review states, and an expired personal token after a failure.
  await refreshStatus();
  emit("finished");
}
</script>

<template>
  <div class="border-default rounded-xl border p-6">
    <div class="mb-4 flex items-center gap-2">
      <UIcon name="i-simple-icons-figshare" class="size-6" />

      <h3 class="text-lg font-semibold">Archive to Figshare</h3>
    </div>

    <p v-if="showPublishControls" class="mb-5 text-sm">
      <ULink
        to="https://figshare.com"
        target="_blank"
        class="text-primary underline"
        >Figshare</ULink
      >
      is a repository where researchers share posters, figures, datasets and
      other outputs. Each poster in this batch is published on your own Figshare
      account as its own item of type Poster, with a DOI. The whole batch uses
      one license and one set of categories. Posters are processed one at a
      time.
    </p>

    <UiSpinner v-if="statusPending && !status" class="py-8" />

    <UAlert
      v-else-if="statusError"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-x"
      title="Figshare publishing isn't available right now"
      :description="
        parseApiError(statusError).statusMessage ||
        'Please try again later, or download your files instead.'
      "
    />

    <UAlert
      v-else-if="status && !status.configured"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-x"
      title="Figshare publishing isn't available right now"
      description="Please try again later, or download your files instead."
    />

    <MaintenanceNotice v-else-if="status?.paused" maintenance-key="figshare" />

    <template v-else-if="status">
      <FigshareAccountConnect
        v-if="showPublishControls || !status.connected"
        :status="status"
        :authorize-query="{ bulkJobId: jobId }"
        :tracking-data="trackingData"
        @changed="() => refreshStatus()"
      />

      <template v-if="status.connected && showPublishControls">
        <UAlert
          v-if="status.optionsError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-x"
          class="mb-4"
          :title="status.optionsError"
        >
          <template #actions>
            <UButton size="xs" variant="outline" @click="() => refreshStatus()">
              Try again
            </UButton>
          </template>
        </UAlert>

        <MaintenanceNotice
          v-if="status.draftReason === 'maintenance'"
          maintenance-key="figsharePublish"
          class="mb-4"
        />

        <UAlert
          v-else-if="status.draftOnly"
          color="info"
          variant="subtle"
          icon="i-lucide-flask-conical"
          class="mb-4"
          title="Test site: nothing is published to Figshare"
          description="Here the button creates each poster's Figshare item as a private draft with its metadata and files, then stops. Only you can see the drafts, and you can delete them on Figshare. Real publishing happens only on posters.science."
        />

        <UAlert
          v-else-if="status.localPublishesToFigshare"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          class="mb-4"
          :title="FIGSHARE_LOCAL_LIVE_NOTICE.title"
          :description="FIGSHARE_LOCAL_LIVE_NOTICE.description"
        />

        <UAlert
          v-if="anyUnderReview"
          color="info"
          variant="subtle"
          icon="i-lucide-hourglass"
          class="mb-4"
          title="Waiting for your institution's review"
          description="Some posters were submitted to your institution's Figshare and are waiting for its review. Publish again to check whether they are public yet; nothing is sent to Figshare twice."
        />

        <UAlert
          v-if="licenseUnavailable"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          class="mb-4"
          :title="
            batchLicense
              ? `Your Figshare account doesn't offer this batch's license (${batchLicense})`
              : 'This batch has no license yet'
          "
          description="Every poster in a batch keeps the same license. Choose one your Figshare account offers below, such as CC BY 4.0: it replaces the license on every poster in this batch. You can also publish this batch to Zenodo instead."
        />

        <UAlert
          v-if="postersMissingDetails.length > 0"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          class="mb-4"
          title="Figshare needs a few more details"
        >
          <template #description>
            <ul class="mt-1 space-y-2">
              <li
                v-for="entry in postersMissingDetails"
                :key="entry.row.itemId"
              >
                <span class="font-medium">{{ entry.row.title }}</span>

                <ULink
                  :to="
                    sharePosterEditPath(entry.row.posterId, {
                      bulkImportJobId: jobId,
                      bulkWizardStep: 'publish',
                    })
                  "
                  class="text-primary ml-2 underline"
                >
                  Edit metadata
                </ULink>

                <ul class="list-inside list-disc">
                  <li v-for="item in entry.missing" :key="item">{{ item }}</li>
                </ul>
              </li>
            </ul>
          </template>
        </UAlert>

        <FigshareItemChoices
          v-model:category-ids="selectedCategoryIds"
          v-model:license-id="licenseChoice"
          :licenses="batchLicenseOptions"
          :categories="status.categories ?? []"
          category-help="Applies to every poster in this upload. Pick the closest fields. Figshare requires at least one."
          :license-help="licenseHelp"
          :disabled="publishing || changingLicense"
          :license-disabled="licenseLocked"
        />

        <p class="text-muted mt-5 max-w-xl text-xs">
          Figshare has no fields for affiliations, language, funder identifiers
          or most conference details. The conference goes into each description,
          and everything else stays in poster.json, which is uploaded with each
          poster. Once published, a Figshare item can't be deleted, only updated
          with new versions.
        </p>

        <div class="mt-6">
          <UButton
            color="primary"
            size="lg"
            icon="i-lucide-upload-cloud"
            :loading="publishing"
            :disabled="!readyToPublish"
            @click="publishAll"
          >
            {{
              status.draftOnly
                ? "Create private drafts on Figshare"
                : "Publish all to Figshare"
            }}
          </UButton>

          <CompletionEmailNotice
            v-if="publishing"
            class="mt-2"
            what="publishing to Figshare"
          />
        </div>

        <UAlert
          v-if="draftsCreated > 0 && !publishing"
          color="success"
          variant="subtle"
          icon="i-lucide-file-check"
          class="mt-4"
          :title="
            draftsCreated === 1
              ? 'Private draft created on Figshare'
              : `${draftsCreated} private drafts created on Figshare`
          "
          description="Nothing was published, so the posters stay unpublished here. Open each draft from the table below. You can delete the drafts on Figshare."
        />

        <UAlert
          v-if="stoppedEarly"
          color="warning"
          variant="soft"
          icon="i-lucide-info"
          class="mt-4"
          title="Publishing paused"
          description="Fix the failed poster, then use Publish all to Figshare again. Posters already published are skipped."
        />
      </template>

      <UAlert
        v-if="allPublished && !checking"
        color="success"
        variant="soft"
        icon="i-lucide-circle-check"
        class="mt-4"
        title="All posters in this batch are published."
      />
    </template>

    <UAlert
      v-if="checking && !allPublished"
      color="neutral"
      variant="soft"
      icon="i-lucide-loader-circle"
      :ui="{ icon: 'animate-spin' }"
      class="mt-4"
      title="Checking publication status…"
      description="Loading each poster's publication status for this batch."
    />
  </div>
</template>
