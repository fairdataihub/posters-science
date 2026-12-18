<script setup lang="ts">
withDefaults(defineProps<{ title?: string; description?: string }>(), {
  title: "AI can make mistakes",
  description: "Review the extracted details before publishing.",
});
</script>

<template>
  <UAlert
    color="info"
    variant="soft"
    icon="i-lucide-info"
    :title="title"
    :description="description"
  />
</template>
