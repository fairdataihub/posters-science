<script setup lang="ts">
import {
  DASHBOARD_BATCH_STATUS_OPTIONS,
  type DashboardBatchStatus,
} from "~/utils/dashboardBatchStatus";
import type {
  InProgressFilter,
  DashboardDraftType,
  InProgressFilterOption,
} from "~/types/dashboard";

defineProps<{
  kinds: InProgressFilterOption[];
  resultSummary: string;
  /** The feed is still loading: the summary shows a placeholder. */
  loading?: boolean;
}>();

const search = defineModel<string>("search", { required: true });
const kind = defineModel<InProgressFilter>("kind", { required: true });
const statuses = defineModel<DashboardBatchStatus[]>("statuses", {
  required: true,
});
const draftTypes = defineModel<DashboardDraftType[]>("draftTypes", {
  required: true,
});
const filterCount = computed(
  () => statuses.value.length + draftTypes.value.length,
);
const workflowStatusOptions = DASHBOARD_BATCH_STATUS_OPTIONS.map((option) => ({
  ...option,
  label: option.value === "draft" ? "Drafts" : option.label,
}));
const draftTypeOptions = [
  { value: "first", label: "First poster drafts" },
  { value: "version", label: "Version drafts" },
];
const draft = ref(search.value);

watch(search, (value) => {
  draft.value = value;
});

function clearAll() {
  search.value = "";
  statuses.value = [];
  draftTypes.value = [];
}
</script>

<template>
  <UDashboardToolbar
    :ui="{ root: 'flex-col items-stretch justify-start gap-0 pt-4' }"
  >
    <DiscoverSearchBar
      v-model="draft"
      :committed="search"
      scope="drafts"
      placeholder="Search draft titles and batch names..."
      button-label="Search"
      @submit="search = draft.trim()"
    >
      <template v-if="kinds.length > 1" #leading>
        <USelect
          v-model="kind"
          :items="kinds"
          :icon="kinds.find((option) => option.value === kind)?.icon"
          value-key="value"
          label-key="label"
          aria-label="Show"
          class="w-full sm:w-48"
        />
      </template>

      <div class="flex grow items-center justify-between gap-3">
        <USkeleton v-if="loading" class="h-5 w-48" />

        <p v-else class="text-muted text-sm" aria-live="polite">
          {{ resultSummary }}
        </p>

        <UPopover :content="{ align: 'end' }">
          <UTooltip text="In progress filters">
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-sliders-horizontal"
              aria-label="In progress filters"
            >
              <template v-if="filterCount" #trailing>
                <UBadge color="primary" size="xs">{{ filterCount }}</UBadge>
              </template>
            </UButton>
          </UTooltip>

          <template #content>
            <div class="w-80 max-w-[calc(100vw-2rem)] space-y-5 p-4">
              <UCheckboxGroup
                v-model="draftTypes"
                legend="Draft type"
                :items="draftTypeOptions"
                size="sm"
              />

              <p class="text-muted text-xs">
                First and version drafts filter individual posters. Use Batches
                in the Show menu for conference drafts.
              </p>

              <UCheckboxGroup
                v-model="statuses"
                legend="Workflow status"
                :items="workflowStatusOptions"
                size="sm"
              />

              <p class="text-muted text-xs">
                Drafts includes individual and batch drafts at any stage. Other
                statuses show the matching workflow stage.
              </p>

              <UButton
                label="Clear filters"
                color="neutral"
                variant="ghost"
                size="xs"
                :disabled="!filterCount"
                @click="
                  statuses = [];
                  draftTypes = [];
                "
              />
            </div>
          </template>
        </UPopover>
      </div>
    </DiscoverSearchBar>

    <div
      v-if="search || filterCount"
      class="flex flex-wrap items-center gap-2 pb-4"
    >
      <UBadge v-if="search" color="primary" variant="subtle">
        Search: {{ search }}
        <UButton
          icon="i-lucide-x"
          aria-label="Clear in progress search"
          size="xs"
          variant="link"
          @click="search = ''"
        />
      </UBadge>

      <UBadge
        v-for="draftType in draftTypes"
        :key="draftType"
        color="primary"
        variant="subtle"
      >
        {{
          draftTypeOptions.find((option) => option.value === draftType)?.label
        }}
        <UButton
          icon="i-lucide-x"
          :aria-label="`Remove ${draftType} draft filter`"
          size="xs"
          variant="link"
          @click="
            draftTypes = draftTypes.filter((value) => value !== draftType)
          "
        />
      </UBadge>

      <UBadge
        v-for="status in statuses"
        :key="status"
        color="primary"
        variant="subtle"
      >
        {{
          workflowStatusOptions.find((option) => option.value === status)?.label
        }}
        <UButton
          icon="i-lucide-x"
          :aria-label="`Remove ${status} filter`"
          size="xs"
          variant="link"
          @click="statuses = statuses.filter((value) => value !== status)"
        />
      </UBadge>

      <UButton
        label="Clear all"
        color="neutral"
        variant="ghost"
        size="xs"
        @click="clearAll"
      />
    </div>
  </UDashboardToolbar>
</template>
