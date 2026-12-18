<script setup lang="ts">
// Settings used to live here, so old links and bookmarks still reach it.
definePageMeta({
  middleware: (to) =>
    navigateTo(
      { path: "/settings", query: to.query, hash: to.hash },
      { redirectCode: 301, replace: true },
    ),
});
</script>

<template>
  <div />
</template>
