<script setup lang="ts">
import BulkImportMetadataGrid from "~/components/conferences/BulkImportMetadataGrid.vue";
import type { BulkPosterSubmissionJob } from "#shared/types/bulkPosterSubmissionJob";

/**
 * Batch metadata step: edits every poster's metadata in an in-app,
 * spreadsheet-style grid (replaces the Excel download / upload round trip).
 */
const props = defineProps<{
  bulkJobId: string | null;
  completedPosterCount: number;
}>();

const emit = defineEmits<{
  imported: [posterIds: number[]];
  dirtyChange: [dirty: boolean];
  posterRemoved: [job: BulkPosterSubmissionJob];
}>();

const gridRef = ref<{
  reload: () => Promise<void>;
  save: () => Promise<boolean>;
  discard: () => void;
  prepareStepTransition: () => Promise<boolean>;
  openSpreadsheet: () => void;
  dirty: boolean;
  saving: boolean;
} | null>(null);

/** Save pending grid edits; resolves false if saving failed. */
async function saveIfDirty(): Promise<boolean> {
  if (!gridRef.value?.dirty) return true;
  return gridRef.value.save();
}

async function prepareStepTransition(): Promise<boolean> {
  return (await gridRef.value?.prepareStepTransition()) ?? true;
}

defineExpose({
  saveIfDirty,
  prepareStepTransition,
  openSpreadsheet: () => gridRef.value?.openSpreadsheet(),
  dirty: computed(() => gridRef.value?.dirty ?? false),
  saving: computed(() => gridRef.value?.saving ?? false),
});

const disabled = computed(
  () => !props.bulkJobId || props.completedPosterCount === 0,
);

// Reload when more posters finish extracting.
watch(
  () => props.completedPosterCount,
  (next, prev) => {
    if (next > prev) gridRef.value?.reload();
  },
);
</script>

<template>
  <div class="space-y-4">
    <UAlert
      v-if="disabled"
      color="neutral"
      variant="subtle"
      icon="i-lucide-hourglass"
      description="Metadata becomes editable once at least one poster has finished extraction."
    />

    <BulkImportMetadataGrid
      v-else
      ref="gridRef"
      :bulk-job-id="bulkJobId"
      @saved="(ids) => emit('imported', ids)"
      @dirty-change="(value) => emit('dirtyChange', value)"
      @poster-removed="(job) => emit('posterRemoved', job)"
    />
  </div>
</template>
