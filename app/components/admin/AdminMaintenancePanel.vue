<script setup lang="ts">
import {
  FIGSHARE_MODE_LABELS,
  FIGSHARE_SWITCH_KEYS,
  FIGSHARE_TEST_SITE_LIVE_KEY,
  MAINTENANCE_DESCRIPTIONS,
  MAINTENANCE_FALLBACK_MESSAGES,
  MAINTENANCE_LABELS,
  MAINTENANCE_OVERLAPS,
  ZENODO_MODE_LABELS,
  ZENODO_SIGN_IN_KEYS,
  figshareKeyFor,
  figshareModeFor,
  figshareSwitchesFor,
  isFigshareSwitchKey,
  isZenodoSignInKey,
  zenodoModeFor,
  zenodoSwitchesFor,
  type FigshareMode,
  type MaintenanceKey,
  type ZenodoMode,
} from "#shared/utils/maintenance";

import type { AdminMaintenanceRow } from "./types";

const emit = defineEmits<{ (e: "changed"): void }>();

const toast = useToast();

const { refresh: refreshPublicMaintenance } = useMaintenance();

const {
  data: maintenanceData,
  refresh: refreshMaintenance,
  status: maintenanceStatus,
} = await useFetch<{
  data: AdminMaintenanceRow[];
  figshareSiteDraftOnly: boolean;
  figshareSiteLocal: boolean;
  figshareProductionApi: boolean;
  figshareApiHost: string;
}>("/api/admin/maintenance");

const flags = computed(() => maintenanceData.value?.data ?? []);

// Zenodo and Figshare each pair two switches into one item with modes.
function isGroupedKey(key: string) {
  return isZenodoSignInKey(key) || isFigshareSwitchKey(key);
}

const standaloneFlags = computed(() =>
  flags.value.filter((row) => !isGroupedKey(row.key)),
);

const zenodoOAuthRow = computed(() =>
  flags.value.find((row) => row.key === "zenodoOAuth"),
);

const zenodoTokenRow = computed(() =>
  flags.value.find((row) => row.key === "zenodoToken"),
);

const figshareOffRow = computed(() =>
  flags.value.find((row) => row.key === "figshare"),
);

const figsharePublishRow = computed(() =>
  flags.value.find((row) => row.key === "figsharePublish"),
);

const figshareTestSiteLiveRow = computed(() =>
  flags.value.find((row) => row.key === FIGSHARE_TEST_SITE_LIVE_KEY),
);

// Not production: Figshare starts at Drafts only, and Live is its own switch.
const figshareSiteDraftOnly = computed(
  () => maintenanceData.value?.figshareSiteDraftOnly ?? false,
);

// Publish runs go to figshare.com, where a test item stays public until
// Figshare support takes it down. Assume so until the answer arrives.
const figshareProductionApi = computed(
  () => maintenanceData.value?.figshareProductionApi ?? true,
);

type Draft = { enabled: boolean; message: string };

// Local edit buffers, so several workflows can be adjusted and then saved as
// one change rather than one request per item.
const drafts = ref<Record<string, Draft>>({});

function seedDrafts(rows: AdminMaintenanceRow[]) {
  const next: Record<string, Draft> = {};

  for (const row of rows) {
    next[row.key] = { enabled: row.enabled, message: row.message };
  }

  drafts.value = next;
}

watch(flags, seedDrafts, { immediate: true });

function draftFor(key: string): Draft {
  return (drafts.value[key] ??= { enabled: false, message: "" });
}

function savedRow(key: string) {
  return flags.value.find((row) => row.key === key);
}

/** Puts these switches back to what is saved. */
function undo(keys: readonly string[]) {
  for (const key of keys) {
    const saved = savedRow(key);

    draftFor(key).enabled = saved?.enabled ?? false;
    draftFor(key).message = saved?.message ?? "";
  }
}

function rowIsDirty(row: AdminMaintenanceRow) {
  const draft = draftFor(row.key);

  return draft.enabled !== row.enabled || draft.message !== row.message;
}

const dirtyRows = computed(() => flags.value.filter(rowIsDirty));

const isDirty = computed(() => dirtyRows.value.length > 0);

// Switches being turned on. These are the ones that actually stop user traffic,
// so they are what the confirmation is about.
// The Figshare test site switch turns publishing on, not off, so it gets its
// own warning instead, and only while that publishing reaches figshare.com.
const newlyPausedRows = computed(() =>
  dirtyRows.value.filter(
    (row) =>
      row.key !== FIGSHARE_TEST_SITE_LIVE_KEY &&
      draftFor(row.key).enabled &&
      !row.enabled,
  ),
);

const turningOnTestSiteLive = computed(
  () =>
    figshareProductionApi.value &&
    draftFor(FIGSHARE_TEST_SITE_LIVE_KEY).enabled &&
    !savedRow(FIGSHARE_TEST_SITE_LIVE_KEY)?.enabled,
);

// Workflows with one switch show as Live or Paused, like the others' modes.
type PauseMode = "live" | "paused";

const PAUSE_MODES = [
  { value: "live", label: "Live" },
  { value: "paused", label: "Paused" },
] as const;

const PAUSE_MODE_LABELS: Record<PauseMode, string> = {
  live: "Live",
  paused: "Paused",
};

function pauseModeFor(enabled: boolean): PauseMode {
  return enabled ? "paused" : "live";
}

function setPauseMode(row: AdminMaintenanceRow, mode: string) {
  const enabled = mode === "paused";

  draftFor(row.key).enabled = enabled;

  // Back to the saved state is an undo, so the message goes back too. That
  // keeps a live item from holding an unsaved message nobody can see.
  if (enabled === row.enabled) draftFor(row.key).message = row.message;
}

const savedZenodoMode = computed(() =>
  zenodoModeFor({
    zenodoOAuth: zenodoOAuthRow.value?.enabled ?? false,
    zenodoToken: zenodoTokenRow.value?.enabled ?? false,
  }),
);

// The Zenodo item writes one message, saved on both switches.
const zenodoMessage = computed({
  get: () => draftFor("zenodoOAuth").message,
  set: (message: string) => {
    for (const key of ZENODO_SIGN_IN_KEYS) draftFor(key).message = message;
  },
});

const zenodoMode = computed<ZenodoMode>({
  get: () =>
    zenodoModeFor({
      zenodoOAuth: draftFor("zenodoOAuth").enabled,
      zenodoToken: draftFor("zenodoToken").enabled,
    }),
  set: (mode) => {
    if (mode === zenodoMode.value) return;

    const switches = zenodoSwitchesFor(mode);
    const backToSaved = mode === savedZenodoMode.value;

    // A message written for one mode rarely fits another, so a new mode
    // starts from the default and going back restores what was saved.
    for (const key of ZENODO_SIGN_IN_KEYS) {
      draftFor(key).enabled = switches[key];
      draftFor(key).message = backToSaved ? (savedRow(key)?.message ?? "") : "";
    }
  },
});

const zenodoDirty = computed(() =>
  dirtyRows.value.some((row) => isZenodoSignInKey(row.key)),
);

const savedFigshareMode = computed(() =>
  figshareModeFor(
    {
      figshare: figshareOffRow.value?.enabled ?? false,
      figsharePublish: figsharePublishRow.value?.enabled ?? false,
      figshareTestSiteLive: figshareTestSiteLiveRow.value?.enabled ?? false,
    },
    figshareSiteDraftOnly.value,
  ),
);

const figshareMode = computed<FigshareMode>({
  get: () =>
    figshareModeFor(
      {
        figshare: draftFor("figshare").enabled,
        figsharePublish: draftFor("figsharePublish").enabled,
        figshareTestSiteLive: draftFor(FIGSHARE_TEST_SITE_LIVE_KEY).enabled,
      },
      figshareSiteDraftOnly.value,
    ),
  set: (mode) => {
    if (mode === figshareMode.value) return;

    const switches = figshareSwitchesFor(mode, figshareSiteDraftOnly.value);
    const backToSaved = mode === savedFigshareMode.value;

    // Same as Zenodo: a new mode starts from the default message and going
    // back restores what was saved.
    for (const key of FIGSHARE_SWITCH_KEYS) {
      draftFor(key).enabled = switches[key];
      draftFor(key).message = backToSaved ? (savedRow(key)?.message ?? "") : "";
    }
  },
});

// Each mode's message lives on the switch that is on in that mode.
const figshareMessage = computed({
  get: () => {
    const key = figshareKeyFor(figshareMode.value, figshareSiteDraftOnly.value);

    return key ? draftFor(key).message : "";
  },
  set: (message: string) => {
    const key = figshareKeyFor(figshareMode.value, figshareSiteDraftOnly.value);

    if (key) draftFor(key).message = message;
  },
});

const figshareDirty = computed(() =>
  dirtyRows.value.some((row) => isFigshareSwitchKey(row.key)),
);

type Tone = "success" | "warning" | "error";

// What users have right now, for the summary at the top.
const activeItems = computed(() => {
  const items: { label: string; mode: string; tone: Tone }[] =
    standaloneFlags.value
      .filter((row) => row.enabled)
      .map((row) => ({
        label: labelFor(row.key),
        mode: "Paused",
        tone: "warning",
      }));

  if (savedZenodoMode.value !== "live") {
    items.push({
      label: "Zenodo",
      mode: ZENODO_MODE_LABELS[savedZenodoMode.value],
      tone: savedZenodoMode.value === "off" ? "error" : "warning",
    });
  }

  if (savedFigshareMode.value !== "live") {
    items.push({
      label: "Figshare",
      mode: FIGSHARE_MODE_LABELS[savedFigshareMode.value],
      tone: savedFigshareMode.value === "off" ? "error" : "warning",
    });
  }

  return items;
});

const saving = ref(false);
const confirmOpen = ref(false);

function labelFor(key: string) {
  return MAINTENANCE_LABELS[key as MaintenanceKey] ?? key;
}

// Lists changes the way the panel shows them, so each pair of Zenodo or
// Figshare switches reads as one change to its item.
function changeLabels(rows: AdminMaintenanceRow[]) {
  const labels = rows
    .filter((row) => !isGroupedKey(row.key))
    .map((row) =>
      draftFor(row.key).enabled === row.enabled
        ? `${labelFor(row.key)} message`
        : `${labelFor(row.key)} set to ${PAUSE_MODE_LABELS[pauseModeFor(draftFor(row.key).enabled)]}`,
    );

  if (rows.some((row) => isZenodoSignInKey(row.key))) {
    labels.push(
      zenodoMode.value === savedZenodoMode.value
        ? "Zenodo message"
        : `Zenodo set to ${ZENODO_MODE_LABELS[zenodoMode.value]}`,
    );
  }

  if (rows.some((row) => isFigshareSwitchKey(row.key))) {
    labels.push(
      figshareMode.value === savedFigshareMode.value
        ? "Figshare message"
        : `Figshare set to ${FIGSHARE_MODE_LABELS[figshareMode.value]}`,
    );
  }

  return labels;
}

const dirtyLabels = computed(() => changeLabels(dirtyRows.value));

const newlyPausedLabels = computed(() => changeLabels(newlyPausedRows.value));

const unsavedCount = computed(
  () =>
    `${dirtyLabels.value.length} unsaved ${dirtyLabels.value.length === 1 ? "change" : "changes"}`,
);

function requestSave() {
  if (!isDirty.value || saving.value) return;

  if (newlyPausedRows.value.length > 0 || turningOnTestSiteLive.value) {
    confirmOpen.value = true;

    return;
  }

  save();
}

async function save() {
  if (!isDirty.value || saving.value) return;

  saving.value = true;
  confirmOpen.value = false;

  const payload = dirtyRows.value.map((row) => ({
    key: row.key,
    enabled: draftFor(row.key).enabled,
    message: draftFor(row.key).message,
  }));

  // Read now, the refresh below reseeds the drafts
  const lines = dirtyLabels.value;

  try {
    await $fetch("/api/admin/maintenance", {
      method: "PUT",
      body: { flags: payload },
    });

    toast.add({
      title: lines.length === 1 ? lines[0] : `${lines.length} changes saved`,
      description: lines.length === 1 ? undefined : `${lines.join(". ")}.`,
      color: payload.some((flag) => flag.enabled) ? "warning" : "success",
    });

    await Promise.all([refreshMaintenance(), refreshPublicMaintenance()]);
    emit("changed");
  } catch (error) {
    const { statusMessage } = parseApiError(error);

    toast.add({
      title: "Failed to update maintenance",
      description: statusMessage,
      color: "error",
    });
  } finally {
    saving.value = false;
  }
}

function resetAll() {
  seedDrafts(flags.value);
}

const confirmCopy = computed(() => {
  const paused = newlyPausedLabels.value.length;

  if (!turningOnTestSiteLive.value) {
    return {
      title: "Pause these workflows?",
      description:
        "Users will not be able to use them until you set them back to Live.",
      label: paused === 1 ? "Pause workflow" : `Pause ${paused} workflows`,
    };
  }

  if (paused === 0) {
    return {
      title: "Publish to Figshare from this test site?",
      description:
        "Every Figshare publish run on this site will make a real, public item.",
      label: "Turn on Live",
    };
  }

  return {
    title: "Save these changes?",
    description:
      "Some workflows will pause, and Figshare will publish for real from this test site.",
    label: "Save changes",
  };
});

function previewMessage(row: AdminMaintenanceRow) {
  return (
    draftFor(row.key).message.trim() ||
    MAINTENANCE_FALLBACK_MESSAGES[row.key as MaintenanceKey]
  );
}
</script>

<template>
  <div class="space-y-6">
    <UiSpinner v-if="maintenanceStatus === 'pending'" size="lg" class="h-40" />

    <template v-else>
      <div class="space-y-2">
        <div class="flex items-center gap-2">
          <UIcon
            :name="
              activeItems.length
                ? 'material-symbols:build'
                : 'material-symbols:check-circle-outline'
            "
            class="size-5 shrink-0"
            :class="activeItems.length ? 'text-warning' : 'text-success'"
          />

          <h2 class="text-lg font-semibold">
            {{
              activeItems.length === 0
                ? "Everything is live"
                : `${activeItems.length} ${activeItems.length === 1 ? "workflow isn't" : "workflows aren't"} live`
            }}
          </h2>
        </div>

        <ul v-if="activeItems.length" class="flex flex-wrap gap-2">
          <li v-for="item in activeItems" :key="item.label">
            <UBadge
              :color="item.tone"
              variant="subtle"
              :label="`${item.label}: ${item.mode}`"
            />
          </li>
        </ul>

        <p class="text-muted text-sm">
          Saved changes reach users within about ten seconds, and every change
          is recorded in the audit log.
        </p>
      </div>

      <section class="space-y-2" aria-labelledby="maintenance-posters">
        <h3 id="maintenance-posters" class="text-sm font-semibold">
          Posters and accounts
        </h3>

        <UCard :ui="{ body: 'p-0 sm:p-0' }">
          <ul class="divide-default divide-y">
            <AdminMaintenanceItem
              v-for="row in standaloneFlags"
              :key="row.key"
              :title="labelFor(row.key)"
              :description="MAINTENANCE_DESCRIPTIONS[row.key as MaintenanceKey]"
              :modes="PAUSE_MODES"
              :mode="pauseModeFor(draftFor(row.key).enabled)"
              :saved-label="PAUSE_MODE_LABELS[pauseModeFor(row.enabled)]"
              :tone="row.enabled ? 'warning' : 'success'"
              :dirty="rowIsDirty(row)"
              :mode-changed="draftFor(row.key).enabled !== row.enabled"
              :open="draftFor(row.key).enabled"
              @update:mode="setPauseMode(row, $event)"
              @undo="undo([row.key])"
            >
              <template #details>
                <AdminMaintenanceItemDetails
                  v-model:message="draftFor(row.key).message"
                  :overlap="MAINTENANCE_OVERLAPS[row.key as MaintenanceKey]"
                  show-message
                  :preview-title="`${labelFor(row.key)} is paused`"
                  :preview-message="previewMessage(row)"
                  note="Shown on the affected pages. The matching buttons are disabled, and the server refuses the request even if a button is bypassed."
                  :paused-since="row.enabled ? row.enabledAt : null"
                  :changed-at="row.updated"
                  :changed-by="row.updatedBy?.emailAddress ?? null"
                />
              </template>
            </AdminMaintenanceItem>
          </ul>
        </UCard>
      </section>

      <section class="space-y-2" aria-labelledby="maintenance-publishing">
        <h3 id="maintenance-publishing" class="text-sm font-semibold">
          Publishing
        </h3>

        <UCard :ui="{ body: 'p-0 sm:p-0' }">
          <ul class="divide-default divide-y">
            <AdminMaintenanceZenodoItem
              v-if="zenodoOAuthRow && zenodoTokenRow"
              v-model:mode="zenodoMode"
              v-model:message="zenodoMessage"
              :oauth-row="zenodoOAuthRow"
              :token-row="zenodoTokenRow"
              :dirty="zenodoDirty"
              @undo="undo(ZENODO_SIGN_IN_KEYS)"
            />

            <AdminMaintenanceFigshareItem
              v-if="
                figshareOffRow && figsharePublishRow && figshareTestSiteLiveRow
              "
              v-model:mode="figshareMode"
              v-model:message="figshareMessage"
              :off-row="figshareOffRow"
              :publish-row="figsharePublishRow"
              :test-site-live-row="figshareTestSiteLiveRow"
              :dirty="figshareDirty"
              :site-draft-only="figshareSiteDraftOnly"
              :local-site="maintenanceData?.figshareSiteLocal ?? false"
              :production-api="figshareProductionApi"
              :api-host="maintenanceData?.figshareApiHost ?? ''"
              @undo="undo(FIGSHARE_SWITCH_KEYS)"
            />
          </ul>
        </UCard>
      </section>

      <!-- Stays in view while there is something to save. Leaves room on the
           right for the floating feedback button. -->
      <Transition
        enter-active-class="motion-safe:transition motion-safe:duration-150"
        enter-from-class="opacity-0 motion-safe:translate-y-2"
        leave-active-class="motion-safe:transition motion-safe:duration-100"
        leave-to-class="opacity-0"
      >
        <div
          v-if="isDirty"
          class="border-default bg-default sticky bottom-6 z-20 me-16 flex flex-wrap items-center gap-3 rounded-lg border p-3 shadow-lg sm:me-20"
        >
          <!-- Small screens show the count only. Each row already carries its
               own Unsaved badge, and a tall bar would cover the list. -->
          <p class="min-w-0 text-sm font-medium sm:flex-1">
            <span class="sm:hidden">{{ unsavedCount }}</span>

            <span class="hidden sm:inline">
              {{ unsavedCount }}:
              <span class="text-muted font-normal">
                {{ dirtyLabels.join(", ") }}
              </span>
            </span>
          </p>

          <div class="ms-auto flex items-center gap-2">
            <UButton
              size="sm"
              color="neutral"
              variant="outline"
              label="Discard"
              :disabled="saving"
              @click="resetAll"
            />

            <UButton
              size="sm"
              label="Save changes"
              :loading="saving"
              :disabled="saving"
              @click="requestSave"
            />
          </div>
        </div>
      </Transition>
    </template>

    <UModal
      v-model:open="confirmOpen"
      :title="confirmCopy.title"
      :description="confirmCopy.description"
    >
      <template #body>
        <div class="space-y-4">
          <ul
            v-if="newlyPausedLabels.length"
            class="list-inside list-disc space-y-1 text-sm"
          >
            <li v-for="label in newlyPausedLabels" :key="label">
              {{ label }}
            </li>
          </ul>

          <AdminMaintenanceFigshareLiveWarning v-if="turningOnTestSiteLive" />
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            label="Cancel"
            @click="confirmOpen = false"
          />

          <UButton
            :color="turningOnTestSiteLive ? 'error' : 'warning'"
            :label="confirmCopy.label"
            :loading="saving"
            @click="save"
          />
        </div>
      </template>
    </UModal>
  </div>
</template>
