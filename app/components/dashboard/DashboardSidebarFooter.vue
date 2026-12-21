<script setup lang="ts">
import type { NavigationMenuItem } from "@nuxt/ui";

// The foot of the sidebar: the person's profile and settings, then the help
// and legal links the site footer carries on other pages. Contact Us stays in
// the site header, so it's in one place.

defineProps<{
  collapsed?: boolean;
}>();

const items = computed<NavigationMenuItem[][]>(() => [
  [
    {
      // Your own profile page, public or private.
      label: "Your profile",
      icon: "i-lucide-circle-user",
      to: "/profile/me",
    },
    {
      label: "Settings",
      icon: "i-lucide-settings",
      to: "/settings",
      exact: true,
    },
  ],
  [
    {
      label: "FAQ",
      icon: "i-lucide-circle-help",
      to: "/faq",
    },
    {
      label: "Terms of Use",
      icon: "i-lucide-scroll-text",
      to: "/terms",
    },
    {
      label: "Privacy Policy",
      icon: "i-lucide-shield-check",
      to: "/privacy",
    },
  ],
]);
</script>

<template>
  <UNavigationMenu
    :collapsed="collapsed"
    :items="items"
    orientation="vertical"
    tooltip
    aria-label="Account and help"
  />
</template>
