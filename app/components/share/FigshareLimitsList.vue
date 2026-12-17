<script setup lang="ts">
import type { RouteLocationRaw } from "vue-router";

// Posters over Figshare's limits, one row each. Scrolls inside its own box.
defineProps<{
  posters: {
    id: number | string;
    name?: string;
    overLimit: string[];
    editTo?: RouteLocationRaw;
  }[];
}>();
</script>

<template>
  <ul
    class="divide-y divide-current/15 overflow-y-auto overscroll-contain rounded-md border border-current/15"
  >
    <li
      v-for="poster in posters"
      :key="poster.id"
      class="flex items-center justify-between gap-4 px-3 py-2"
    >
      <div class="min-w-0">
        <p v-if="poster.name" class="truncate font-medium" :title="poster.name">
          {{ poster.name }}
        </p>

        <p v-for="item in poster.overLimit" :key="item" class="break-words">
          {{ item }}
        </p>
      </div>

      <UButton
        v-if="poster.editTo"
        size="xs"
        variant="outline"
        class="shrink-0"
        icon="i-lucide-pencil"
        label="Edit metadata"
        :to="poster.editTo"
      />
    </li>
  </ul>
</template>
