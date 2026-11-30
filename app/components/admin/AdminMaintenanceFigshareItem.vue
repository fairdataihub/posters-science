<script setup lang="ts">
import {
  FIGSHARE_MODE_DESCRIPTIONS,
  FIGSHARE_MODE_LABELS,
  FIGSHARE_MODES,
  MAINTENANCE_FALLBACK_MESSAGES,
  MAINTENANCE_LABELS,
  figshareKeyFor,
  figshareModeFor,
  type FigshareMode,
} from "#shared/utils/maintenance";

import type { AdminMaintenanceRow } from "./types";

// The figshare and figsharePublish switches edited as one Figshare mode, so an
// admin picks Live, Drafts only or Off instead of two switches.
const props = defineProps<{
  offRow: AdminMaintenanceRow;
  publishRow: AdminMaintenanceRow;
  dirty: boolean;
  /** Not production: runs stop at a private draft in every mode. */
  siteDraftOnly: boolean;
}>();

const emit = defineEmits<{ undo: [] }>();

const mode = defineModel<FigshareMode>("mode", { required: true });
const message = defineModel<string>("message", { required: true });

const savedMode = computed(() =>
  figshareModeFor({
    figshare: props.offRow.enabled,
    figsharePublish: props.publishRow.enabled,
  }),
);

const modes = FIGSHARE_MODES.map((value) => ({
  value,
  label: FIGSHARE_MODE_LABELS[value],
}));

const noticeKey = computed(() => figshareKeyFor(mode.value));

const previewMessage = computed(() =>
  noticeKey.value
    ? message.value.trim() || MAINTENANCE_FALLBACK_MESSAGES[noticeKey.value]
    : "",
);

const PREVIEW_NOTES: Record<FigshareMode, string> = {
  live: "",
  draftsOnly:
    "Shown on the Figshare publish form. The button reads Create private draft on Figshare, and the run stops before publishing. Running it again once Figshare is live updates the same draft and publishes it.",
  off: "Shown at the top of the publish page. Figshare is disabled in the repository picker, and connecting and publishing are blocked.",
};

function toneFor(value: FigshareMode) {
  if (value === "live") return "success" as const;

  return value === "off" ? ("error" as const) : ("warning" as const);
}

const rows = computed(() => [props.offRow, props.publishRow]);

// The saved mode started when its switch was paused.
const pausedSince = computed(() => {
  const key = figshareKeyFor(savedMode.value);

  return rows.value.find((row) => row.key === key)?.enabledAt ?? null;
});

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
    title="Figshare"
    description="Connecting a Figshare account and publishing to it. Drafts only keeps the form working but stops each run at a private draft, so nothing becomes public."
    :modes="modes"
    :saved-label="FIGSHARE_MODE_LABELS[savedMode]"
    :tone="toneFor(savedMode)"
    :dirty="dirty"
    :mode-changed="mode !== savedMode"
    :open="mode !== 'live'"
    @undo="emit('undo')"
  >
    <template v-if="siteDraftOnly" #hint>
      <p class="text-muted mt-1 flex gap-1 text-xs">
        <UIcon
          name="material-symbols:info-outline"
          class="mt-0.5 size-3.5 shrink-0"
        />
        This site isn't production, so every Figshare run stops at a private
        draft whatever the mode. Drafts only still shows its notice here.
      </p>
    </template>

    <template #details>
      <AdminMaintenanceItemDetails
        v-model:message="message"
        :summary="FIGSHARE_MODE_DESCRIPTIONS[mode]"
        :show-message="noticeKey !== null"
        :placeholder="
          mode === 'off'
            ? undefined
            : 'Explain why posters stop at a private draft for now'
        "
        :preview-title="
          noticeKey ? `${MAINTENANCE_LABELS[noticeKey]} is paused` : undefined
        "
        :preview-message="previewMessage"
        :note="PREVIEW_NOTES[mode]"
        :paused-since="mode === savedMode ? pausedSince : null"
        :changed-at="lastChangedRow?.updated ?? null"
        :changed-by="lastChangedRow?.updatedBy?.emailAddress ?? null"
      />
    </template>
  </AdminMaintenanceItem>
</template>
