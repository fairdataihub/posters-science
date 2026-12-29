<script setup lang="ts">
import { resolveDoiUrl } from "#shared/utils/doi";
import { FIGSHARE_LOCAL_LIVE_NOTICE } from "#shared/utils/maintenance";
import type { FigsharePosterFormStatus } from "#shared/types/figsharePublishForm";
import FigshareAccountConnect from "~/components/share/FigshareAccountConnect.vue";
import FigshareItemChoices from "~/components/share/FigshareItemChoices.vue";
import FigshareLimitsSection from "~/components/share/FigshareLimitsSection.vue";
import { parseApiError } from "~/utils/apiError";
import {
  publishPosterViaFigshareStream,
  type FigsharePublishData,
  type FigshareStreamEvent,
} from "~/utils/figsharePublishStream";

const props = defineProps<{
  posterId: string;
  posterDetailsUrl: string;
}>();

const emit = defineEmits<{ published: [] }>();

const {
  data: status,
  pending: statusPending,
  error: statusError,
  refresh: refreshStatus,
} = useFetch<FigsharePosterFormStatus>("/api/release/figshare", {
  query: { posterId: props.posterId },
  server: false,
});

// Form choices
const selectedLicenseId = ref<number | undefined>(undefined);
const selectedCategoryIds = ref<number[]>([]);

watch(
  status,
  (value) => {
    if (!value) return;

    if (selectedLicenseId.value === undefined && value.suggestedLicenseId) {
      selectedLicenseId.value = value.suggestedLicenseId;
    }

    if (
      selectedCategoryIds.value.length === 0 &&
      value.suggestedCategoryIds?.length
    ) {
      selectedCategoryIds.value = [...value.suggestedCategoryIds];
    }
  },
  { immediate: true },
);

const missing = computed(() => status.value?.missing ?? []);
const overLimit = computed(() => status.value?.overLimit ?? []);
const limitedPosters = computed(() =>
  overLimit.value.length > 0
    ? [
        {
          id: Number(props.posterId),
          overLimit: overLimit.value,
          extras: status.value?.extras ?? [],
        },
      ]
    : [],
);

const underReview = computed(() => status.value?.linked?.status === "review");
const isFigshareVersion = computed(
  () => status.value?.familyRepository === "figshare",
);

const readyToPublish = computed(
  () =>
    !!status.value?.connected &&
    !status.value.optionsError &&
    missing.value.length === 0 &&
    overLimit.value.length === 0 &&
    !!selectedLicenseId.value &&
    selectedCategoryIds.value.length > 0,
);

const hasIssues = computed(
  () => missing.value.length > 0 || overLimit.value.length > 0,
);

const showFixes = computed(
  () =>
    !!status.value?.configured &&
    !status.value.paused &&
    status.value.familyRepository !== "zenodo" &&
    !publishing.value,
);

// Publication progress
type Step = {
  id: string;
  label: string;
  status: "pending" | "in_progress" | "completed" | "skipped" | "error";
};

const defaultSteps = (): Step[] => [
  { id: "deposition", label: "Preparing the Figshare item", status: "pending" },
  { id: "upload_metadata", label: "Sending metadata", status: "pending" },
  { id: "upload_files", label: "Uploading poster files", status: "pending" },
  {
    id: "publish",
    label: !status.value?.draftOnly
      ? "Publishing on Figshare"
      : status.value.draftReason === "maintenance"
        ? "Publishing (paused for maintenance)"
        : "Publishing (skipped on this site)",
    status: "pending",
  },
];

const publishing = ref(false);
const publishError = ref("");
const publishComplete = ref(false);
const publishResult = ref<FigsharePublishData | null>(null);
const steps = ref<Step[]>(defaultSteps());

const resultUrl = computed(() => {
  const result = publishResult.value;

  if (!result) return "";
  if (result.doi) return resolveDoiUrl(result.doi);

  return result.url ?? "";
});

function resetPublish() {
  publishing.value = false;
  publishError.value = "";
  publishComplete.value = false;
  publishResult.value = null;
  steps.value = defaultSteps();
}

function handleEvent(event: FigshareStreamEvent) {
  if (event.step === "complete") {
    publishComplete.value = true;
    publishResult.value = (event.data ?? null) as typeof publishResult.value;
    steps.value.forEach((step) => {
      if (step.status !== "error" && step.status !== "skipped") {
        step.status = "completed";
      }
    });

    // A private draft leaves the poster unpublished, so the page stays put.
    if (publishResult.value?.draftOnly) {
      window.umami?.track("figshare_draft_created", {
        posterId: props.posterId,
      });

      return;
    }

    window.umami?.track("figshare_publish_completed", {
      posterId: props.posterId,
    });

    if (!publishResult.value?.underReview) {
      setTimeout(() => emit("published"), 3000);
    }

    return;
  }

  if (event.step === "error") {
    publishError.value = event.message || "An error occurred";
    window.umami?.track("figshare_publish_error", {
      posterId: props.posterId,
    });

    const active = steps.value.find((step) => step.status === "in_progress");

    if (active) active.status = "error";

    return;
  }

  const step = steps.value.find((entry) => entry.id === event.step);

  if (step) step.status = event.status as Step["status"];
}

async function publish() {
  if (!readyToPublish.value || !selectedLicenseId.value) return;

  resetPublish();
  publishing.value = true;
  window.umami?.track("figshare_publish_started", { posterId: props.posterId });

  const result = await publishPosterViaFigshareStream(
    {
      posterId: props.posterId,
      licenseId: selectedLicenseId.value,
      categoryIds: selectedCategoryIds.value,
      // The button said private draft, so the run must not publish even if
      // an admin picked Live after this form loaded.
      draftReason: status.value?.draftOnly
        ? (status.value.draftReason ?? "site")
        : null,
    },
    handleEvent,
  );

  if (!result.success && !publishError.value) {
    publishError.value = result.error;
  }
}
</script>

<template>
  <div class="border-default rounded-xl border p-6">
    <div class="mb-4 flex items-center gap-2">
      <UIcon name="i-simple-icons-figshare" class="size-6" />

      <h3 class="text-lg font-semibold">Publish to Figshare</h3>
    </div>

    <!-- Shown before connecting, so fixes come first. -->
    <template v-if="showFixes">
      <UAlert
        v-if="missing.length > 0"
        color="neutral"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :ui="{ icon: 'text-warning' }"
        class="mb-4"
        title="Figshare needs a few more details"
      >
        <template #description>
          <ul class="list-inside list-disc">
            <li v-for="item in missing" :key="item">{{ item }}</li>
          </ul>
        </template>

        <template #actions>
          <UButton
            size="xs"
            color="neutral"
            variant="outline"
            :to="`/share/${posterId}`"
          >
            Edit metadata
          </UButton>
        </template>
      </UAlert>

      <FigshareLimitsSection
        title="This poster is above Figshare's limits"
        :posters="limitedPosters"
        :edit-path="(id) => `/share/${id}`"
        :refresh="refreshStatus"
      />
    </template>

    <p class="mb-5 text-sm">
      <ULink
        to="https://figshare.com"
        target="_blank"
        class="text-primary underline"
        >Figshare</ULink
      >
      is a repository where researchers share posters, figures, datasets and
      other outputs. Your poster is published on your own Figshare account with
      a DOI, as an item of type Poster.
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

    <UAlert
      v-else-if="status?.familyRepository === 'zenodo'"
      color="info"
      variant="subtle"
      icon="i-lucide-info"
      title="Earlier versions of this poster are on Zenodo"
      description="New versions go to the same repository as the earlier ones, so publish this version to Zenodo."
    />

    <template v-else-if="status">
      <FigshareAccountConnect
        v-if="status.connected || !hasIssues"
        :status="status"
        :authorize-query="{ posterId }"
        :tracking-data="{ posterId }"
        @changed="() => refreshStatus()"
      />

      <!-- Progress -->
      <template v-if="status.connected && publishing">
        <div class="space-y-3">
          <div
            v-for="step in steps"
            :key="step.id"
            class="flex items-center gap-3"
          >
            <UIcon
              v-if="step.status === 'completed'"
              name="i-lucide-circle-check"
              class="text-success size-5 shrink-0"
            />

            <UIcon
              v-else-if="step.status === 'in_progress'"
              name="i-lucide-loader"
              class="text-primary size-5 shrink-0 animate-spin"
            />

            <UIcon
              v-else-if="step.status === 'error'"
              name="i-lucide-circle-x"
              class="text-error size-5 shrink-0"
            />

            <UIcon
              v-else-if="step.status === 'skipped'"
              name="i-lucide-circle-minus"
              class="text-muted size-5 shrink-0"
            />

            <UIcon
              v-else
              name="i-lucide-circle-dashed"
              class="text-muted size-5 shrink-0"
            />

            <span
              :class="[
                step.status === 'completed' && 'text-success',
                step.status === 'in_progress' && 'text-highlighted font-medium',
                step.status === 'error' && 'text-error',
                (step.status === 'pending' || step.status === 'skipped') &&
                  'text-muted',
              ]"
            >
              {{ step.label }}
            </span>
          </div>
        </div>

        <div v-if="publishError" class="mt-5">
          <p class="text-error mb-3 text-sm">{{ publishError }}</p>

          <UButton color="primary" @click="resetPublish">Try Again</UButton>
        </div>

        <div
          v-if="publishComplete && publishResult?.draftOnly"
          class="mt-5 flex flex-col gap-4"
        >
          <UAlert
            v-if="publishResult.draftReason === 'maintenance'"
            color="warning"
            variant="subtle"
            icon="material-symbols:build"
            title="Saved as a private draft on Figshare"
            description="Publishing to Figshare is paused for maintenance, so we stopped before making it public. The draft has your metadata and files, and only you can see it. Your poster is still unpublished here. Once publishing is back, publish again from this page. That updates this same draft and makes it public."
          />

          <UAlert
            v-else
            color="info"
            variant="subtle"
            icon="i-lucide-flask-conical"
            title="Private draft ready on Figshare"
            description="This site doesn't publish to Figshare. The draft has your metadata and files, and only you can see it. Your poster is still unpublished here. Delete the draft on Figshare when you're done checking it, or run this again to update it."
          />

          <p v-if="publishResult.doi" class="text-muted text-sm">
            Reserved DOI, active only once published:
            <span class="font-mono">{{ publishResult.doi }}</span>
          </p>

          <div class="flex flex-wrap items-center gap-3">
            <UButton
              v-if="publishResult.privateUrl"
              color="primary"
              icon="i-lucide-external-link"
              :href="publishResult.privateUrl"
              target="_blank"
              rel="noopener noreferrer"
              external
            >
              Open the private draft
            </UButton>

            <UButton variant="outline" @click="resetPublish">
              Back to the form
            </UButton>
          </div>
        </div>

        <div v-else-if="publishComplete" class="mt-5 flex flex-col gap-4">
          <UAlert
            v-if="publishResult?.underReview"
            color="info"
            variant="subtle"
            icon="i-lucide-hourglass"
            title="Submitted to your institution's Figshare for review"
            description="Your institution reviews items before they are public. Once it approves the poster, come back here and publish again to finish. Nothing is sent to Figshare twice."
          />

          <template v-else>
            <UAlert
              color="success"
              variant="subtle"
              icon="i-lucide-circle-check"
              title="Your poster has been published to Figshare!"
            />

            <p class="text-sm">
              Your poster is also registered in Posters.science and is
              discoverable under
              <NuxtLink to="/discover" class="text-primary font-medium"
                >Find Posters</NuxtLink
              >.
            </p>
          </template>

          <div class="flex flex-wrap items-center gap-3">
            <UButton
              v-if="resultUrl"
              color="primary"
              icon="i-lucide-external-link"
              :href="resultUrl"
              target="_blank"
              rel="noopener noreferrer"
              external
            >
              View on Figshare
            </UButton>

            <UButton
              v-if="!publishResult?.underReview"
              variant="outline"
              :to="posterDetailsUrl"
            >
              View Poster Details
            </UButton>
          </div>
        </div>
      </template>

      <!-- Form -->
      <template v-else-if="status.connected">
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
          description="Here the button creates your poster's Figshare item as a private draft with its metadata and files, then stops. Only you can see the draft, and you can delete it on Figshare. Real publishing happens only on posters.science."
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
          v-if="underReview"
          color="info"
          variant="subtle"
          icon="i-lucide-hourglass"
          class="mb-4"
          title="Waiting for your institution's review"
          description="This poster was submitted to your institution's Figshare and is waiting for its review. Publish again to check whether it is public yet; nothing is sent to Figshare twice."
        />

        <p v-if="isFigshareVersion" class="text-muted mb-4 text-sm">
          This will be published as a new version of your poster's existing
          Figshare item. Figshare numbers its versions itself.
        </p>

        <FigshareItemChoices
          v-model:category-ids="selectedCategoryIds"
          v-model:license-id="selectedLicenseId"
          :licenses="status.licenses ?? []"
          :categories="status.categories ?? []"
        />

        <p class="text-muted mt-5 max-w-xl text-xs">
          We don't send language, funder identifiers or most conference details
          to Figshare. The conference goes into the description, and everything
          else stays in poster.json, which is uploaded with your poster. Once
          published, a Figshare item can't be deleted, only updated with new
          versions.
        </p>

        <div class="mt-6">
          <UButton
            color="primary"
            size="lg"
            :disabled="!readyToPublish"
            @click="publish"
          >
            {{
              status.draftOnly
                ? "Create private draft on Figshare"
                : underReview
                  ? "Check review and finish"
                  : "Publish to Figshare"
            }}
          </UButton>
        </div>
      </template>
    </template>
  </div>
</template>
