<script setup lang="ts">
const { goShareIndividualPoster, goSharePosterBatch } =
  useSharePostersChooser();

const options = [
  {
    key: "single",
    title: "One poster",
    icon: "i-lucide-file-up",
    description:
      "Share a poster to be displayed on Posters.Science and archived on Zenodo.",
    points: [
      "Upload your poster",
      "AI fills in the details for you to review",
      "Publish with its own DOI",
    ],
    action: goShareIndividualPoster,
  },
  {
    key: "batch",
    title: "A conference's posters",
    icon: "i-lucide-files",
    description:
      "Share your conference's posters together, displayed on Posters.Science and archived on Zenodo.",
    points: [
      "Upload the conference's poster files",
      "Add the conference details and one license for every poster. AI fills in the rest for you to review",
      "Publish them all together, each with its own DOI",
    ],
    action: goSharePosterBatch,
  },
];
</script>

<template>
  <!-- Cards share four subgrid rows (header, description, steps, arrow) so the
       rows line up side by side even when one header is taller. -->
  <div class="grid gap-8 sm:grid-cols-2 lg:gap-10">
    <button
      v-for="option in options"
      :key="option.key"
      type="button"
      class="group border-default bg-default hover:border-primary/60 focus-visible:ring-primary relative row-span-4 grid grid-rows-subgrid gap-3 rounded-2xl border p-5 text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:outline-none"
      @click="option.action"
    >
      <div class="flex flex-col items-start gap-4">
        <span
          class="bg-primary/10 text-primary group-hover:bg-primary/15 flex size-16 shrink-0 items-center justify-center rounded-xl transition-colors"
        >
          <UIcon :name="option.icon" class="size-10" />
        </span>

        <h2 class="text-lg font-semibold">{{ option.title }}</h2>
      </div>

      <p class="text-muted text-sm text-pretty">
        {{ option.description }}
      </p>

      <ol class="space-y-2 text-sm">
        <li
          v-for="(point, index) in option.points"
          :key="point"
          class="flex items-start gap-2.5"
        >
          <span
            class="bg-elevated text-muted mt-px flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-medium tabular-nums"
            aria-hidden="true"
          >
            {{ index + 1 }}
          </span>

          <span>{{ point }}</span>
        </li>
      </ol>

      <UIcon
        name="i-lucide-arrow-right"
        class="bg-primary/10 text-primary group-hover:bg-primary group-hover:text-inverted size-10 self-end justify-self-end rounded-full p-2.5 transition-colors"
        aria-hidden="true"
      />
    </button>
  </div>
</template>
