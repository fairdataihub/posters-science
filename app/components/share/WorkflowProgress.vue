<script setup lang="ts">
const props = withDefaults(
  defineProps<{
    active: number;
    labels: string[];
    available?: boolean[];
    mobileOnly?: boolean;
  }>(),
  { available: () => [], mobileOnly: false },
);
const emit = defineEmits<{ select: [index: number] }>();
const expanded = ref(false);
const label = computed(() => props.labels[props.active] || props.labels[0]);
function select(index: number) {
  if (!props.available[index]) return;
  emit("select", index);
  expanded.value = false;
}
</script>
<template>
  <div
    class="border-default rounded-lg border p-3 sm:hidden"
    aria-label="Upload progress"
  >
    <div class="mb-2 flex items-center justify-between gap-3">
      <div class="min-w-0">
        <span class="font-medium">{{ label }}</span>

        <span class="text-muted ml-2 text-xs"
          >Step {{ active + 1 }} of {{ labels.length }}</span
        >
      </div>

      <UPopover v-model:open="expanded"
        ><UButton
          icon="i-lucide-list-ordered"
          trailing-icon="i-lucide-chevron-down"
          color="neutral"
          variant="ghost"
          size="sm"
          aria-label="View all upload steps"
        />

        <template #content
          ><ol class="w-64 space-y-1 p-3" aria-label="All upload steps">
            <li v-for="(step, index) in labels" :key="step">
              <button
                type="button"
                class="flex w-full items-center gap-3 rounded px-2 py-2 text-left text-sm disabled:cursor-default"
                :class="
                  index === active
                    ? 'bg-primary/10 text-primary font-medium'
                    : 'text-muted'
                "
                :aria-current="index === active ? 'step' : undefined"
                :disabled="!available[index]"
                @click="select(index)"
              >
                <span
                  class="border-default inline-flex size-6 items-center justify-center rounded-full border text-xs"
                  ><UIcon
                    v-if="index < active"
                    name="i-lucide-check"
                    class="size-4"
                  />

                  <template v-else>{{ index + 1 }}</template></span
                >{{ step }}
              </button>
            </li>
          </ol></template
        ></UPopover
      >
    </div>

    <UProgress
      :model-value="active + 1"
      :max="labels.length"
      size="xs"
      :aria-label="`Step ${active + 1} of ${labels.length}`"
    />
  </div>

  <ol
    v-if="!mobileOnly"
    class="border-default hidden flex-wrap gap-3 border-b pb-5 text-sm sm:flex"
    aria-label="Upload progress"
  >
    <li
      v-for="(step, index) in labels"
      :key="step"
      class="flex items-center gap-2"
      :class="index === active ? 'text-primary font-medium' : 'text-muted'"
      :aria-current="index === active ? 'step' : undefined"
    >
      <button
        type="button"
        class="focus-visible:outline-primary flex items-center gap-2 rounded px-1 py-1 enabled:hover:underline disabled:cursor-default"
        :disabled="!available[index]"
        @click="select(index)"
      >
        <span
          class="inline-flex size-6 items-center justify-center rounded-full border"
          :class="
            index === active
              ? 'border-primary bg-primary text-inverted'
              : 'border-default'
          "
          ><UIcon v-if="index < active" name="i-lucide-check" class="size-4" />

          <template v-else>{{ index + 1 }}</template></span
        >
        {{ step }}
      </button>

      <UIcon
        v-if="index < labels.length - 1"
        name="i-lucide-chevron-right"
        class="text-dimmed size-3"
      />
    </li>
  </ol>
</template>
