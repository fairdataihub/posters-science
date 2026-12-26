<script setup lang="ts">
defineProps<{ value: unknown }>();
const expanded = ref<boolean>();
const revision = ref(0);
function setExpanded(value: boolean) {
  expanded.value = value;
  revision.value += 1;
}
</script>
<template>
  <div class="flex min-h-0 flex-col gap-3">
    <div class="flex flex-wrap gap-2">
      <UButton
        label="Expand all"
        icon="i-lucide-unfold-vertical"
        size="xs"
        color="neutral"
        variant="outline"
        @click="setExpanded(true)"
      />

      <UButton
        label="Collapse all"
        icon="i-lucide-fold-vertical"
        size="xs"
        color="neutral"
        variant="outline"
        @click="setExpanded(false)"
      />
    </div>

    <div
      class="bg-elevated/40 border-default min-h-0 overflow-auto rounded-lg border p-3 font-mono text-xs"
      aria-label="Poster metadata JSON"
    >
      <ShareJsonTreeNode :key="revision" :value="value" :expanded="expanded" />
    </div>
  </div>
</template>
