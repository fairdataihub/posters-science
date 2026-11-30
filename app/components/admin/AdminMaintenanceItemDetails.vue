<script setup lang="ts">
// What a paused workflow does to users: an optional message for them, a
// preview of the notice, and when it was paused and by whom.
const props = defineProps<{
  /** What this mode stops, in a sentence. */
  summary?: string;
  /** What another switch also stops, so overlaps are not a surprise. */
  overlap?: string;
  showMessage: boolean;
  placeholder?: string;
  /** Title of the notice users see. Leave out to use the preview slot. */
  previewTitle?: string;
  previewMessage?: string;
  /** Where the notice appears and what else changes. */
  note: string;
  pausedSince: string | null;
  changedAt: string | null;
  changedBy: string | null;
}>();

const message = defineModel<string>("message", { default: "" });

const history = computed(() => {
  const parts: string[] = [];

  if (props.pausedSince) {
    parts.push(`On since ${formatDateTime(props.pausedSince)}.`);
  }

  if (props.changedAt) {
    parts.push(
      `Last changed ${formatDateTime(props.changedAt)}${props.changedBy ? ` by ${props.changedBy}` : ""}.`,
    );
  }

  return parts.join(" ");
});
</script>

<template>
  <div class="border-default bg-default space-y-4 rounded-lg border p-4">
    <div v-if="summary || overlap" class="space-y-1">
      <p v-if="summary" class="text-sm">{{ summary }}</p>

      <p v-if="overlap" class="text-muted flex gap-1 text-xs">
        <UIcon
          name="material-symbols:info-outline"
          class="mt-0.5 size-3.5 shrink-0"
        />

        {{ overlap }}
      </p>
    </div>

    <div class="grid gap-4" :class="showMessage ? 'lg:grid-cols-2' : ''">
      <UFormField
        v-if="showMessage"
        label="Message shown to users"
        help="Leave blank to use the default."
      >
        <UTextarea
          v-model="message"
          :rows="3"
          :maxlength="500"
          :placeholder="
            placeholder ??
            'Explain what is happening and when it should be back'
          "
          class="w-full"
        />
      </UFormField>

      <div class="space-y-2">
        <p class="text-muted text-xs">What users see</p>

        <slot name="preview">
          <UAlert
            v-if="previewTitle"
            color="warning"
            variant="subtle"
            icon="material-symbols:build"
            :title="previewTitle"
            :description="previewMessage"
          />
        </slot>

        <p class="text-muted text-xs">{{ note }}</p>
      </div>
    </div>

    <p v-if="history" class="text-muted text-xs">{{ history }}</p>
  </div>
</template>
