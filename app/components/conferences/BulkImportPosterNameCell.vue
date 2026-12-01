<script setup lang="ts">
/**
 * A poster's name in the metadata grid's first column, with its Delete poster
 * button under it. Shared by posters with rows and those with none yet.
 */
defineProps<{
  posterName: string;
  /** Stay below the sticky header while scrolling a poster's long group. */
  sticky?: boolean;
}>();

const emit = defineEmits<{ remove: [] }>();
</script>

<template>
  <span
    class="flex flex-col items-start gap-1 text-sm font-normal"
    :class="{ 'sticky top-12': sticky }"
  >
    <span class="[overflow-wrap:anywhere]">{{ posterName }}</span>

    <!-- Link style: no padding, so it lines up with the name above. -->
    <UButton
      size="xs"
      color="error"
      variant="link"
      icon="i-lucide-trash-2"
      label="Delete poster"
      class="px-0 opacity-70 group-hover:opacity-100 hover:opacity-100 focus-visible:opacity-100"
      :aria-label="`Delete ${posterName} from this batch`"
      @click="emit('remove')"
    />
  </span>
</template>
