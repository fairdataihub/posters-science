<script setup lang="ts">
/**
 * Shown in every form that puts a batch on a submission hold (worksheets sent
 * to the team, or Contact us from the Review Posters spreadsheet), before it
 * is sent. The organizer ticks the box to say they understand the submission
 * locks until we've looked into it; the form's send button waits for it.
 */
defineProps<{
  /** What locks and until when, for this flow. */
  description: string;
}>();

const acknowledged = defineModel<boolean>("acknowledged", { required: true });
</script>

<template>
  <UAlert
    color="warning"
    variant="subtle"
    icon="i-lucide-lock"
    title="Your submission will be locked"
    :description="description"
  >
    <template #actions>
      <UCheckbox
        v-model="acknowledged"
        label="I understand my submission is locked until you email me"
      />
    </template>
  </UAlert>
</template>
