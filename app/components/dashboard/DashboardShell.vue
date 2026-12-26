<script setup lang="ts">
defineProps<{ enabled: boolean }>();
</script>
<template>
  <UDashboardGroup unit="rem" :class="enabled ? 'absolute inset-0' : 'contents'"
    ><UDashboardSidebar
      v-if="enabled"
      id="dashboard"
      collapsible
      resizable
      class="bg-elevated/25"
      :collapsed-size="4"
      :min-size="16"
      :default-size="17"
      :ui="{
        root: 'min-h-0',
        header:
          'h-auto min-h-(--ui-header-height) flex-col items-stretch gap-2 px-3 py-3',
        body: 'py-4',
      }"
      ><template #header="{ collapsed }"
        ><NuxtLink
          v-if="!collapsed"
          to="/"
          class="text-highlighted flex min-h-10 items-center px-2.5 text-2xl font-bold"
          aria-label="Posters.science home"
          >Posters.science</NuxtLink
        >
      </template>

      <template #default="{ collapsed }"
        ><DashboardSidebarNav :collapsed="collapsed"
      /></template>

      <template #footer="{ collapsed }"
        ><DashboardSidebarFooter :collapsed="collapsed" /></template
    ></UDashboardSidebar>

    <slot
  /></UDashboardGroup>
</template>
