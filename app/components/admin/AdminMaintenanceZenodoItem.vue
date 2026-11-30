<script setup lang="ts">
import {
  MAINTENANCE_FALLBACK_MESSAGES,
  ZENODO_MODE_DESCRIPTIONS,
  ZENODO_MODE_LABELS,
  ZENODO_MODES,
  ZENODO_OFF_FALLBACK_MESSAGE,
  ZENODO_OFF_LABEL,
  zenodoModeFor,
  type ZenodoMode,
} from "#shared/utils/maintenance";

import type { AdminMaintenanceRow } from "./types";

// The zenodoOAuth and zenodoToken switches edited as one Zenodo mode, so an
// admin picks the outcome instead of working out what two switches add up to.
const props = defineProps<{
  oauthRow: AdminMaintenanceRow;
  tokenRow: AdminMaintenanceRow;
  dirty: boolean;
}>();

const emit = defineEmits<{ undo: [] }>();

const mode = defineModel<ZenodoMode>("mode", { required: true });
const message = defineModel<string>("message", { required: true });

const savedMode = computed(() =>
  zenodoModeFor({
    zenodoOAuth: props.oauthRow.enabled,
    zenodoToken: props.tokenRow.enabled,
  }),
);

const modes = ZENODO_MODES.map((value) => ({
  value,
  label: ZENODO_MODE_LABELS[value],
}));

// Only these two modes show users a message. With tokens paused the page
// simply offers the Sign in to Zenodo button on its own.
const showsMessage = computed(
  () => mode.value === "oauthPaused" || mode.value === "off",
);

const previewMessage = computed(
  () =>
    message.value.trim() ||
    (mode.value === "off"
      ? ZENODO_OFF_FALLBACK_MESSAGE
      : MAINTENANCE_FALLBACK_MESSAGES.zenodoOAuth),
);

const PREVIEW_NOTES: Record<ZenodoMode, string> = {
  live: "",
  oauthPaused:
    "Shown on the publish page in place of the Sign in to Zenodo button, followed by the steps to create a token. Users who are already connected are not affected.",
  tokenPaused:
    "No notice. The publish page offers the Sign in to Zenodo button only. Users who are already connected are not affected.",
  off: "Shown once at the top of the dashboard and the publish page. The Zenodo option is disabled in the repository picker and publishing is blocked.",
};

function toneFor(value: ZenodoMode) {
  if (value === "live") return "success" as const;

  return value === "off" ? ("error" as const) : ("warning" as const);
}

const rows = computed(() => [props.oauthRow, props.tokenRow]);

// Zenodo has been in its saved mode since the most recent switch was paused.
const pausedSince = computed(
  () =>
    rows.value
      .flatMap((row) => (row.enabled && row.enabledAt ? [row.enabledAt] : []))
      .sort()
      .at(-1) ?? null,
);

const lastChangedRow = computed(
  () =>
    rows.value
      .filter((row) => row.updated !== null)
      .sort((a, b) => (a.updated ?? "").localeCompare(b.updated ?? ""))
      .at(-1) ?? null,
);
</script>

<template>
  <AdminMaintenanceItem
    v-model:mode="mode"
    title="Zenodo"
    description="Connecting a Zenodo account and publishing to it. Sign-in and personal access tokens can be paused separately, and pausing both turns Zenodo off."
    :modes="modes"
    :saved-label="ZENODO_MODE_LABELS[savedMode]"
    :tone="toneFor(savedMode)"
    :dirty="dirty"
    :mode-changed="mode !== savedMode"
    :open="mode !== 'live'"
    @undo="emit('undo')"
  >
    <template #details>
      <AdminMaintenanceItemDetails
        v-model:message="message"
        :summary="ZENODO_MODE_DESCRIPTIONS[mode]"
        :show-message="showsMessage"
        :placeholder="
          mode === 'off'
            ? undefined
            : 'Explain why signing in with Zenodo is unavailable'
        "
        :note="PREVIEW_NOTES[mode]"
        :paused-since="mode === savedMode ? pausedSince : null"
        :changed-at="lastChangedRow?.updated ?? null"
        :changed-by="lastChangedRow?.updatedBy?.emailAddress ?? null"
      >
        <template #preview>
          <UAlert
            v-if="mode === 'off'"
            color="warning"
            variant="subtle"
            icon="material-symbols:build"
            :title="`${ZENODO_OFF_LABEL} is paused`"
            :description="previewMessage"
          />

          <p
            v-else-if="mode === 'oauthPaused'"
            class="border-default rounded-lg border p-3 text-sm"
          >
            {{ previewMessage }}
          </p>
        </template>
      </AdminMaintenanceItemDetails>
    </template>
  </AdminMaintenanceItem>
</template>
