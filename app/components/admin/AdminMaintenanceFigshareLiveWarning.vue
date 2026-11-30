<script setup lang="ts">
import type { ButtonProps } from "@nuxt/ui";

// Warns an admin before Figshare goes Live on a site that isn't production.
// Shown in the Figshare item and again in the save confirmation.

// Figshare's steps for a takedown: a support ticket titled "Take down request"
// with the DOI and a reason.
const TAKEDOWN_GUIDE_URL =
  "https://info.figshare.com/user-guide/ive-accidentally-set-my-data-to-public-what-should-i-do/";

// Figshare's stage. Its pages need a login that Figshare support hands out, and
// nothing there reaches figshare.com.
const FIGSHARE_STAGING_URL = "https://figsh.com";

const actions: ButtonProps[] = [
  {
    label: "How to request a takedown",
    to: TAKEDOWN_GUIDE_URL,
    target: "_blank",
    trailingIcon: "i-lucide-external-link",
    color: "error",
    variant: "outline",
    size: "xs",
  },
  {
    label: "Figshare staging site",
    to: FIGSHARE_STAGING_URL,
    target: "_blank",
    trailingIcon: "i-lucide-external-link",
    color: "neutral",
    variant: "outline",
    size: "xs",
  },
];
</script>

<template>
  <UAlert
    color="error"
    variant="subtle"
    icon="i-lucide-triangle-alert"
    title="Live publishes real items on figshare.com"
    description="This site publishes to the real figshare.com, so anything published from it is public with a DOI, and you can't delete it. Each test item needs a takedown request to Figshare support. To test publishing, point the Figshare endpoints at Figshare's staging site, figsh.com, instead."
    :actions="actions"
  />
</template>
