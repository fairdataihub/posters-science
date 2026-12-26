<script setup lang="ts">
const open = defineModel<boolean>("open", { required: true });
const emit = defineEmits<{ confirm: [] }>();
</script>
<template>
  <UModal
    v-model:open="open"
    title="Start a new poster draft?"
    description="Returning to Upload starts a separate draft. It will not add another file to this poster. To upload multiple posters together, create a conference batch draft from your dashboard."
  >
    <template #footer>
      <div class="flex w-full flex-wrap justify-end gap-3">
        <UButton
          label="Stay on this draft"
          color="neutral"
          variant="outline"
          @click="open = false"
        />

        <UButton
          label="Continue to Upload"
          icon="i-lucide-file-plus-2"
          @click="emit('confirm')"
        />
      </div>
    </template>
  </UModal>
</template>
