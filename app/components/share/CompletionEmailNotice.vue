<script setup lang="ts">
/**
 * "We'll email you at … once … is complete." Shown while something the
 * server emails about is running: publishing (server/utils/publishEmail.ts)
 * or a batch's extraction. Shows nothing when the account has no email.
 */
const props = defineProps<{
  /** What finishes, e.g. "publishing to Zenodo". */
  what: string;
}>();

const { user } = useUserSession();
const emailAddress = computed(() => user.value?.emailAddress || "");
</script>

<template>
  <p v-if="emailAddress" class="text-muted flex items-start gap-1.5 text-sm">
    <UIcon name="i-lucide-mail" class="mt-0.5 size-4 shrink-0" />

    <span>
      We'll email you at
      <span class="text-highlighted font-medium">{{ emailAddress }}</span>
      once {{ props.what }} is complete.
    </span>
  </p>
</template>
