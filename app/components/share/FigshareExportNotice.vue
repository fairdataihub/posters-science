<script setup lang="ts">
import type { RouteLocationRaw } from "vue-router";
defineProps<{
  posters: {
    id?: string | number;
    name?: string;
    overLimit: string[];
    editTo?: RouteLocationRaw;
  }[];
}>();
const accepted = defineModel<boolean>("accepted", { default: false });
</script>

<template>
  <section
    class="rounded-lg border border-amber-200 bg-amber-50/60 p-4 text-sm dark:border-amber-900 dark:bg-amber-950/20"
    aria-label="Figshare metadata limits"
  >
    <h4 class="font-semibold">Your metadata on Figshare</h4>

    <p class="text-muted mt-1">
      Figshare limits titles to 1,000 characters, descriptions to 20,000
      characters, authors and keywords to 100 each, and affiliations to 10 per
      author. We shorten only the copy sent to Figshare. Your complete metadata
      stays on Posters.science and in the metadata file uploaded with your
      poster.
    </p>

    <template v-if="posters.length">
      <div
        class="mt-3 max-h-64 space-y-3 overflow-y-auto"
        tabindex="0"
        role="region"
        aria-label="Changes to the Figshare export"
      >
        <div
          v-for="(poster, index) in posters"
          :key="poster.id ?? index"
          class="rounded-md bg-white/70 p-3 dark:bg-neutral-900/60"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="font-medium">{{ poster.name || "This poster" }}</p>

            <UButton
              v-if="poster.editTo"
              :to="poster.editTo"
              label="Edit metadata"
              color="neutral"
              variant="link"
              size="xs"
            />
          </div>

          <ul class="text-muted mt-1 list-inside list-disc">
            <li v-for="limit in poster.overLimit" :key="limit">{{ limit }}</li>
          </ul>
        </div>
      </div>

      <UCheckbox
        v-model="accepted"
        class="mt-4"
        label="I understand that only the Figshare copy will be shortened."
      />
    </template>
  </section>
</template>
