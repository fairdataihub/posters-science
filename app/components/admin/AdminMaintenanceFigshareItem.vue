<script setup lang="ts">
import {
  FIGSHARE_MODE_DESCRIPTIONS,
  FIGSHARE_MODE_LABELS,
  FIGSHARE_MODES,
  FIGSHARE_LOCAL_LIVE_NOTICE,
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
  /** Live on a site that isn't production. */
  testSiteLiveRow: AdminMaintenanceRow;
  dirty: boolean;
  /** Not production: Drafts only is the default, and Live is its own switch. */
  siteDraftOnly: boolean;
  /** Local development, where the publish form warns about Live too. */
  localSite: boolean;
  /**
   * Publish runs may reach figshare.com (any host but figsh.com), so Live on a
   * test site gets a warning.
   */
  productionApi: boolean;
  apiHost: string;
}>();

const emit = defineEmits<{ undo: [] }>();

const mode = defineModel<FigshareMode>("mode", { required: true });
const message = defineModel<string>("message", { required: true });

const savedMode = computed(() =>
  figshareModeFor(
    {
      figshare: props.offRow.enabled,
      figsharePublish: props.publishRow.enabled,
      figshareTestSiteLive: props.testSiteLiveRow.enabled,
    },
    props.siteDraftOnly,
  ),
);

const modes = FIGSHARE_MODES.map((value) => ({
  value,
  label: FIGSHARE_MODE_LABELS[value],
}));

const liveOnTestSite = computed(
  () => props.siteDraftOnly && mode.value === "live",
);

// Users only see a notice for it locally. On staging the warning is the
// admin's alone.
const localNotice = computed(
  () => liveOnTestSite.value && props.localSite && props.productionApi,
);

// Test sites that may reach figshare.com start at Drafts only. A site on
// figsh.com follows the production rules, so it gets a hint saying why.
const siteHint = computed(() => {
  if (props.siteDraftOnly) {
    return `This is a test site, so Drafts only is the default for safety. Live publishes real items through ${props.apiHost || "the configured Figshare address"}.`;
  }

  return props.productionApi
    ? ""
    : `Publishing goes to Figshare's staging site, ${props.apiHost}, so Live is the default and nothing reaches figshare.com.`;
});

const noticeKey = computed(() =>
  figshareKeyFor(mode.value, props.siteDraftOnly),
);

const previewMessage = computed(() =>
  noticeKey.value
    ? message.value.trim() || MAINTENANCE_FALLBACK_MESSAGES[noticeKey.value]
    : "",
);

const LIVE_NOTES = {
  notice:
    "Shown on the Figshare publish form on this site. The button reads Publish to Figshare and makes a public item.",
  none: "Nothing extra is shown on the publish form. The button reads Publish to Figshare and publishes the item.",
};

const PREVIEW_NOTES: Record<FigshareMode, string> = {
  live: LIVE_NOTES.none,
  draftsOnly:
    "Shown on the Figshare publish form. The button reads Create private draft on Figshare, and the run stops before publishing. Running it again once Figshare is live updates the same draft and publishes it.",
  off: "Shown at the top of the publish page. Figshare is disabled in the repository picker, and connecting and publishing are blocked.",
};

function toneFor(value: FigshareMode) {
  if (value === "live") return "success" as const;

  return value === "off" ? ("error" as const) : ("warning" as const);
}

const rows = computed(() => [
  props.offRow,
  props.publishRow,
  props.testSiteLiveRow,
]);

// The saved mode started when its switch was turned on.
const savedSince = computed(() => {
  if (props.siteDraftOnly && savedMode.value === "live") {
    return props.testSiteLiveRow.enabledAt;
  }

  const key = figshareKeyFor(savedMode.value, props.siteDraftOnly);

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
    :open="noticeKey !== null || liveOnTestSite"
    @undo="emit('undo')"
  >
    <template v-if="siteHint" #hint>
      <p class="text-muted mt-1 flex gap-1 text-xs">
        <UIcon
          name="material-symbols:info-outline"
          class="mt-0.5 size-3.5 shrink-0"
        />
        {{ siteHint }}
      </p>
    </template>

    <template #details>
      <div class="space-y-3">
        <AdminMaintenanceFigshareLiveWarning
          v-if="liveOnTestSite && productionApi"
        />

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
          :note="localNotice ? LIVE_NOTES.notice : PREVIEW_NOTES[mode]"
          :paused-since="mode === savedMode ? savedSince : null"
          :changed-at="lastChangedRow?.updated ?? null"
          :changed-by="lastChangedRow?.updatedBy?.emailAddress ?? null"
        >
          <template v-if="localNotice" #preview>
            <UAlert
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              :title="FIGSHARE_LOCAL_LIVE_NOTICE.title"
              :description="FIGSHARE_LOCAL_LIVE_NOTICE.description"
            />
          </template>
        </AdminMaintenanceItemDetails>
      </div>
    </template>
  </AdminMaintenanceItem>
</template>
