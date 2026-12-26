<script setup lang="ts">
defineOptions({ name: "ShareJsonTreeNode" });
const props = withDefaults(
  defineProps<{
    value: unknown;
    name?: string;
    depth?: number;
    expanded?: boolean;
  }>(),
  { name: "", depth: 0, expanded: undefined },
);
const entries = computed(() =>
  props.value !== null && typeof props.value === "object"
    ? Object.entries(props.value)
    : [],
);
const container = computed(
  () => props.value !== null && typeof props.value === "object",
);
const kind = computed(() => (Array.isArray(props.value) ? "Array" : "Object"));
const formatted = computed(
  () => JSON.stringify(props.value) ?? String(props.value),
);
</script>
<template>
  <details
    v-if="container && entries.length"
    :open="expanded ?? depth < 1"
    class="group/tree min-w-0"
  >
    <summary
      class="hover:bg-elevated cursor-pointer rounded px-2 py-1.5 break-words"
    >
      <span v-if="name" class="text-primary font-semibold">{{ name }}: </span>

      <span class="text-muted text-xs"
        >{{ kind }} · {{ entries.length }}
        {{ Array.isArray(value) ? "items" : "fields" }}</span
      >
    </summary>

    <div class="border-default ml-3 border-l pl-3">
      <ShareJsonTreeNode
        v-for="[key, item] in entries"
        :key="key"
        :name="key"
        :value="item"
        :depth="depth + 1"
        :expanded="expanded"
      />
    </div>
  </details>

  <div v-else class="px-2 py-1.5 break-words whitespace-pre-wrap">
    <span v-if="name" class="text-primary font-semibold">{{ name }}: </span>

    <span
      :class="
        typeof value === 'string'
          ? 'text-success'
          : value === null
            ? 'text-muted'
            : 'text-warning'
      "
      >{{ formatted }}</span
    >
  </div>
</template>
