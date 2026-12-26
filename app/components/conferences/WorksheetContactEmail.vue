<script setup lang="ts">
/**
 * Asks which email we should use about the worksheets, before they're sent.
 * Starts with the account email; the organizer can change it.
 */

const props = withDefaults(
  defineProps<{
    /** What we'll email about, under the field. Differs per flow. */
    help?: string;
  }>(),
  {
    help: "We'll take a look at your spreadsheets and email you here within 7 days.",
  },
);

const email = defineModel<string>("email", { required: true });

const invalid = computed(
  () => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()),
);
</script>

<template>
  <div class="border-default bg-default space-y-2 rounded-md border p-3">
    <UFormField
      label="Best email to reach you"
      :help="props.help"
      :error="
        email.trim() && invalid ? 'Enter a valid email address.' : undefined
      "
    >
      <UInput
        v-model="email"
        type="email"
        autocomplete="email"
        placeholder="you@example.org"
        :maxlength="254"
        class="w-full"
      />
    </UFormField>
  </div>
</template>
