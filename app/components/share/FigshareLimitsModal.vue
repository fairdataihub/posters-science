<script setup lang="ts">
import {
  FIGSHARE_AFFILIATIONS_MAX,
  FIGSHARE_AUTHORS_MAX,
  FIGSHARE_FUNDING_MAX,
  FIGSHARE_KEYWORDS_MAX,
  type FigshareExtras,
  type FigshareListField,
} from "#shared/utils/figshareLimits";
import { parseApiError } from "~/utils/apiError";

// Previews one issue's entries past Figshare's limits and deletes them once
// the user confirms.
const props = defineProps<{
  /** With the extras of a single issue. */
  posters: { id: number; name?: string; extras: FigshareExtras[] }[];
  /** Reloads the posters after a deletion. */
  refresh: () => Promise<void>;
}>();

const open = defineModel<boolean>("open", { default: false });
const toast = useToast();
const removing = ref(false);

const FIELDS: Record<
  FigshareListField,
  { one: string; many: string; rule: string; tip: string }
> = {
  authors: {
    one: "author",
    many: "authors",
    rule: `Figshare allows ${FIGSHARE_AUTHORS_MAX} authors per poster. We would keep the first ${FIGSHARE_AUTHORS_MAX}, in their current order, and delete the authors below.`,
    tip: `Need to keep someone on this list? Close this and move them into the first ${FIGSHARE_AUTHORS_MAX} authors.`,
  },
  affiliations: {
    one: "affiliation",
    many: "affiliations",
    rule: `Figshare allows ${FIGSHARE_AFFILIATIONS_MAX} affiliations per author. We would keep each author's first ${FIGSHARE_AFFILIATIONS_MAX} and delete the affiliations below.`,
    tip: "The authors themselves stay. Want to keep one of these? Close this and delete a different affiliation from that author first.",
  },
  keywords: {
    one: "keyword",
    many: "keywords",
    rule: `Figshare allows ${FIGSHARE_KEYWORDS_MAX} keywords per poster. We would keep the first ${FIGSHARE_KEYWORDS_MAX} and delete the keywords below.`,
    tip: "Want to keep one of these? Close this and delete a less important keyword first.",
  },
  funding: {
    one: "funding entry",
    many: "funding entries",
    rule: `Figshare allows ${FIGSHARE_FUNDING_MAX} funding entries per poster. We would keep the first ${FIGSHARE_FUNDING_MAX} and delete the entries below.`,
    tip: "Some funders require you to list them, so check these carefully.",
  },
};

const current = computed(() => {
  const field = props.posters.flatMap(({ extras }) => extras)[0]?.field;

  if (!field) return null;

  const groups = props.posters.flatMap((poster) =>
    poster.extras.map((extra) => ({
      title: [poster.name, extra.author].filter(Boolean).join(" – "),
      items: extra.items,
    })),
  );
  const count = groups.reduce((sum, { items }) => sum + items.length, 0);
  const { one, many, rule, tip } = FIELDS[field];

  return {
    field,
    groups,
    count,
    rule,
    tip,
    label: `${count} ${count === 1 ? one : many}`,
  };
});

async function removeAll() {
  if (!current.value || removing.value) return;

  const { field, count, label } = current.value;

  removing.value = true;
  try {
    await $fetch("/api/release/figshare/trim", {
      method: "POST",
      body: { posterIds: props.posters.map(({ id }) => id), field, count },
    });
    toast.add({ title: `Deleted ${label}`, color: "success" });
    open.value = false;
  } catch (error) {
    toast.add({
      title: "Nothing was deleted",
      description:
        parseApiError(error).statusMessage || "Try again in a moment.",
      color: "error",
    });
  }
  await props.refresh();
  removing.value = false;
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="`Delete ${current?.label ?? ''}?`"
    :dismissible="!removing"
    class="max-w-lg"
  >
    <template #body>
      <div v-if="current" class="space-y-2 text-sm">
        <p>{{ current.rule }}</p>

        <p class="text-muted">{{ current.tip }}</p>

        <div
          tabindex="0"
          role="region"
          :aria-label="`${current.label} over the limit`"
          class="border-default max-h-[40vh] overflow-y-auto overscroll-contain rounded-md border"
        >
          <section v-for="(group, index) in current.groups" :key="index">
            <div
              v-if="group.title"
              class="bg-elevated sticky top-0 flex items-center justify-between gap-3 px-3 py-1.5"
            >
              <p class="min-w-0 font-medium break-words">{{ group.title }}</p>

              <UBadge
                color="neutral"
                variant="outline"
                size="sm"
                class="shrink-0"
                :label="`${group.items.length} extra`"
              />
            </div>

            <ul class="divide-default divide-y">
              <li
                v-for="(item, itemIndex) in group.items"
                :key="itemIndex"
                class="px-3 py-1.5 break-words"
              >
                {{ item }}
              </li>
            </ul>
          </section>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="w-full space-y-4">
        <p class="text-sm">
          Deleting changes the metadata everywhere, not just on Figshare, and
          can't be undone.
        </p>

        <div class="flex justify-between gap-3">
          <UButton
            variant="ghost"
            label="Cancel"
            :disabled="removing"
            @click="open = false"
          />

          <UButton
            color="error"
            :label="`Delete ${current?.label ?? ''}`"
            :loading="removing"
            @click="removeAll"
          />
        </div>
      </div>
    </template>
  </UModal>
</template>
