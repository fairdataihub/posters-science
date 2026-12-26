<script setup lang="ts">
import {
  ALLOWED_POSTER_FILE_LABEL,
  MAX_POSTER_FILE_SIZE_LABEL,
  POSTER_FILE_ACCEPT,
  posterFileRejectionReason,
} from "#shared/utils/posterFile";

definePageMeta({
  middleware: ["auth"],
  appShell: true,
});

const ogImage = `https://kalai.fairdataihub.org/api/generate?title=${encodeURIComponent("Share a poster - Posters.science")}&description=${encodeURIComponent("Upload and share your scientific poster with the community")}&app=posters-science&org=fairdataihub`;

useSeoMeta({
  title: "Share a poster",
  description: "Upload and share your poster with the community",
  ogTitle: "Share a poster - Posters.science",
  ogDescription: "Upload and share your scientific poster with the community.",
  ogImage,
});

const { siteEnv } = useRuntimeConfig().public;
const toast = useToast();

const { isActive: isMaintenanceActive } = useMaintenance();
const uploadsPaused = computed(() => isMaintenanceActive("extraction"));

const status = ref(0);
const isUploading = ref(false);
const selectedFiles = ref<File[]>([]);
const error = ref<string | null>(null);
const currentJobId = ref<string | null>(null);

// Poll interval in milliseconds
const POLL_INTERVAL = 3000;

const FILE_HINT = `${ALLOWED_POSTER_FILE_LABEL} up to ${MAX_POSTER_FILE_SIZE_LABEL}`;

// The picker's `accept` filter and drag and drop are both routed through this so
// an unsupported file can never reach the upload request.
const validatePosterFile = (file: File) =>
  posterFileRejectionReason({
    name: file.name,
    type: file.type,
    size: file.size,
  });

const onFilesRejected = (rejections: { file: File; reason: string }[]) => {
  const first = rejections[0];
  if (!first) return;

  error.value = null;
  window.umami?.track("upload_rejected", { reason: first.reason });
  toast.add({
    title: "File not accepted",
    description: `${first.file.name}: ${first.reason}`,
    color: "error",
  });
};

const hasValidFile = computed(
  () =>
    selectedFiles.value.length > 0 &&
    !validatePosterFile(selectedFiles.value[0]!),
);

/** A valid file is picked and uploads are not paused for maintenance. */
const uploadReady = computed(() => hasValidFile.value && !uploadsPaused.value);

interface JobStatusResponse {
  jobId: string;
  status: "pending-extraction" | "processing" | "completed" | "failed";
  completed: boolean;
  posterId: number;
  error: string | null;
}

// Staging-only: build a poster.json with missing mandatory fields as "MISSING"
// and download it for the user. Failures are non-blocking so the redirect to the
// edit page still happens.
const downloadPosterJson = async (posterId: number): Promise<void> => {
  try {
    const response = await fetch(
      `/api/poster/${posterId}/poster-json?fillMissing=1`,
      { credentials: "include" },
    );

    if (!response.ok) {
      throw new Error(`Request failed (${response.status})`);
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "poster.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error("[downloadPosterJson]", err);
    toast.add({
      title: "Download failed",
      description:
        "Could not download poster.json. Opening the editor instead.",
      color: "error",
    });
  }
};

const pollJobStatus = async (jobId: string): Promise<void> => {
  try {
    const response = await $fetch<JobStatusResponse>(
      `/api/poster/job/${jobId}`,
    );

    console.log("[pollJobStatus] response:", response);

    if (
      response.completed &&
      response.status === "completed" &&
      response.posterId
    ) {
      status.value = 4; // Complete
      window.umami?.track("upload_completed", { posterId: response.posterId });

      if (siteEnv === "staging") {
        await downloadPosterJson(response.posterId);
      }

      navigateTo(`/share/${response.posterId}`);

      return;
    }

    if (response.status === "failed") {
      error.value = response.error || "Extraction failed";
      window.umami?.track("upload_failed");
      status.value = 0;
      isUploading.value = false;
      currentJobId.value = null;

      return;
    }

    if (response.status === "processing") {
      status.value = 2; // Processing
    }

    // Continue polling if still pending or processing
    if (
      response.status === "pending-extraction" ||
      response.status === "processing"
    ) {
      setTimeout(() => {
        pollJobStatus(jobId);
      }, POLL_INTERVAL);
    }
  } catch (err: unknown) {
    console.error("Error polling job status:", err);
    error.value = "Failed to check extraction status";
    status.value = 0;
    isUploading.value = false;
    currentJobId.value = null;
  }
};

const uploadFile = async () => {
  if (!selectedFiles.value.length) {
    error.value = "Please select a file to upload";

    return;
  }

  const file = selectedFiles.value[0]!;

  // Last line of defense before the request. The picker and drop handler already
  // reject unsupported files, so reaching this means something bypassed them.
  const rejectionReason = validatePosterFile(file);

  if (rejectionReason) {
    error.value = rejectionReason;

    return;
  }

  isUploading.value = true;
  status.value = 0;
  error.value = null;
  currentJobId.value = null;

  try {
    status.value = 1; // Uploading
    window.umami?.track("upload_started");

    // 1. Upload file to Bunny first
    const formData = new FormData();
    formData.append("file", file);

    const uploadResponse = await $fetch("/api/upload/bunny", {
      method: "POST",
      body: formData,
    });

    if (!uploadResponse.posterId) {
      error.value =
        "Upload failed. Please try again. If the problem persists, please contact us at https://tally.so/r/XxEBYP";
      status.value = 0;
      isUploading.value = false;

      return;
    }

    // Start polling for job completion
    if (uploadResponse.extractionJobId) {
      pollJobStatus(uploadResponse.extractionJobId);
    } else {
      error.value =
        "Upload failed. Please try again. If the problem persists, please contact us at https://tally.so/r/XxEBYP";
      status.value = 0;
      isUploading.value = false;
    }
  } catch (err: unknown) {
    // TODO: Fix this error handling to be more simple
    const errorObj =
      err &&
      typeof err === "object" &&
      "data" in err &&
      err.data &&
      typeof err.data === "object" &&
      "statusMessage" in err.data
        ? err.data
        : null;

    const message =
      err &&
      typeof err === "object" &&
      "message" in err &&
      typeof err.message === "string"
        ? err.message
        : "Upload failed";

    error.value =
      (errorObj && typeof errorObj.statusMessage === "string"
        ? errorObj.statusMessage
        : null) || message;
    status.value = 0;
    isUploading.value = false;
    currentJobId.value = null;
    console.error("Upload error:", err);
  }
};

// Cleanup on unmount
onUnmounted(() => {
  currentJobId.value = null;
});
</script>

<template>
  <DashboardPage
    title="Upload poster"
    :breadcrumb="[{ label: 'Share Posters', to: '/share' }]"
    description="Upload the PDF or image file of your poster."
  >
    <div class="mx-auto w-full max-w-screen-xl">
      <UiSpinner :loading="status === 2 || isUploading" overlay subtle>
        <UCard>
          <div class="space-y-6">
            <ShareWorkflowProgress
              :active="0"
              :labels="['Upload', 'Review details', 'Publish']"
            />

            <MaintenanceNotice maintenance-key="extraction" />

            <UiFileUpload
              variant="compact"
              title="Drag and drop your poster here"
              :accept="POSTER_FILE_ACCEPT"
              :validate-file="validatePosterFile"
              :hint="FILE_HINT"
              :disabled="isUploading"
              class="min-h-72"
              @on-change="selectedFiles = $event"
              @on-reject="onFilesRejected"
            />

            <!-- Upload Progress -->
            <div v-if="isUploading" class="flex flex-col gap-1">
              <UProgress
                v-model="status"
                :max="[
                  'Waiting...',
                  'Uploading...',
                  'Extracting details...',
                  'Generating thumbnail...',
                  'Please wait while we redirect you to your poster...',
                ]"
              >
                <template #status>
                  <div class="flex justify-end text-sm font-medium">
                    <span>{{
                      [
                        "Waiting...",
                        "Uploading...",
                        "Extracting details...",
                        "Generating thumbnail...",
                        "Done",
                      ][status]
                    }}</span>
                  </div>
                </template>
              </UProgress>

              <p v-if="status === 2" class="text-muted text-sm">
                This can take 1–5 minutes.
              </p>
            </div>

            <!-- Error Message -->
            <UAlert
              v-if="error"
              color="error"
              variant="soft"
              title="Upload failed"
              :description="error"
            />
          </div>

          <template #footer>
            <UButton
              :disabled="isUploading || !uploadReady"
              :loading="isUploading"
              :color="uploadReady || isUploading ? 'primary' : 'neutral'"
              :variant="uploadReady || isUploading ? 'solid' : 'subtle'"
              size="lg"
              class="flex w-full justify-center"
              icon="i-lucide-cloud-upload"
              @click="uploadFile"
            >
              Upload poster
            </UButton>
          </template>
        </UCard>
      </UiSpinner>
    </div>
  </DashboardPage>
</template>
