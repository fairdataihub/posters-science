<script setup lang="ts">
// One workflow in the maintenance list: its name, what it covers, a picker for
// its mode, and details that open while it is anything other than live.
type Tone = "success" | "warning" | "error";

const props = defineProps<{
  title: string;
  description: string;
  modes: readonly { value: string; label: string }[];
  /** The saved mode's label, which is what users have right now. */
  savedLabel: string;
  tone: Tone;
  dirty: boolean;
  /** The picked mode differs from the saved one, not only the message. */
  modeChanged: boolean;
  open: boolean;
}>();

const emit = defineEmits<{ undo: [] }>();

const mode = defineModel<string>("mode", { required: true });

const DOT_CLASSES: Record<Tone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  error: "bg-error",
};

const radioItems = computed(() =>
  props.modes.map((item) => ({ value: item.value, label: item.label })),
);
</script>

<template>
  <li class="px-4 py-4 sm:px-5" :class="dirty ? 'bg-primary/5' : ''">
    <div
      class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-8"
    >
      <div class="flex min-w-0 gap-3">
        <span
          class="mt-1.5 size-2.5 shrink-0 rounded-full"
          :class="DOT_CLASSES[tone]"
          aria-hidden="true"
        />

        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h4 class="text-sm font-semibold">{{ title }}</h4>

            <span class="sr-only">Currently {{ savedLabel }}.</span>

            <UBadge v-if="dirty" color="primary" variant="subtle" size="sm">
              {{
                modeChanged
                  ? `Unsaved, currently ${savedLabel}`
                  : "Unsaved message"
              }}
            </UBadge>
          </div>

          <p class="text-muted mt-0.5 max-w-prose text-sm">
            {{ description }}
          </p>

          <slot name="hint" />
        </div>
      </div>

      <!-- Full width on small screens so four modes fit, with long labels
           wrapping instead of scrolling out of view. -->
      <div
        class="flex w-full items-center gap-2 pl-5.5 lg:w-auto lg:shrink-0 lg:pl-0"
      >
        <UButton
          v-if="dirty"
          size="xs"
          color="neutral"
          variant="ghost"
          label="Undo"
          @click="emit('undo')"
        />

        <URadioGroup
          v-model="mode"
          :items="radioItems"
          variant="table"
          orientation="horizontal"
          indicator="hidden"
          size="xs"
          :aria-label="`${title} mode`"
          class="min-w-0 flex-1 lg:flex-none"
          :ui="{
            fieldset: 'min-w-0',
            item: 'flex-1 items-center justify-center px-2 py-1.5 text-center lg:flex-none lg:px-3 lg:whitespace-nowrap',
          }"
        />
      </div>
    </div>

    <div v-if="open && $slots.details" class="mt-4 lg:ml-5.5">
      <slot name="details" />
    </div>
  </li>
</template>
