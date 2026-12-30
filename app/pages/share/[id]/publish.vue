<script setup lang="ts">
import PosterPublishPanel from "~/components/share/PosterPublishPanel.vue";

definePageMeta({
  middleware: ["auth"],
  appShell: true,
});

const route = useRoute();
const { id } = route.params as { id: string };

const ogImage = `https://kalai.fairdataihub.org/api/generate?title=${encodeURIComponent("Publish poster - Posters.science")}&description=${encodeURIComponent("Publish your poster on a trusted open repository")}&app=posters-science&org=fairdataihub`;

useSeoMeta({
  title: "Publish poster",
  description: "Publish your poster on a trusted repository.",
  ogTitle: "Publish poster - Posters.science",
  ogDescription: "Archive your scientific poster on a trusted open repository.",
  ogImage,
});

const { data: posterData } = await useFetch(`/api/poster/${id}`, {
  headers: useRequestHeaders(["cookie"]),
  method: "GET",
});
</script>

<template>
  <DashboardPage
    title="Publish poster"
    :breadcrumb="[
      ...(posterData?.versionRootId
        ? []
        : [{ label: 'Upload poster', to: '/share/new' }]),
      { label: 'Review details', to: `/share/${id}` },
    ]"
    description="Choose where to publish your poster."
  >
    <template #actions>
      <UButton
        variant="outline"
        icon="i-lucide-arrow-left"
        :to="`/share/${id}`"
      >
        Back to edit
      </UButton>
    </template>

    <div class="mx-auto w-full max-w-screen-xl">
      <PosterPublishPanel :poster-id="id" />
    </div>
  </DashboardPage>
</template>
