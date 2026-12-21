<script setup lang="ts">
import {
  FIGSHARE_AFFILIATIONS_MAX,
  FIGSHARE_AUTHORS_MAX,
  FIGSHARE_DESCRIPTION_MAX,
  FIGSHARE_FUNDING_MAX,
  FIGSHARE_KEYWORDS_MAX,
  FIGSHARE_LIST_FIELDS,
  FIGSHARE_TEXT_FIELDS,
  FIGSHARE_TITLE_MAX,
  type FigshareExtras,
  type FigshareLimitField,
  type FigshareListField,
} from "#shared/utils/figshareLimits";

// Goes through posters over Figshare's limits one type of entry at a time.
// The user continues, edits, or previews list extras and deletes them.
const props = defineProps<{
  posters: {
    id: number | string;
    name?: string;
    extras?: FigshareExtras[];
  }[];
  /** Where the metadata is edited, for the wording. */
  editPlace?: "page" | "worksheet";
}>();

const emit = defineEmits<{ remove: [fields: FigshareListField[]] }>();

const place = computed(() => props.editPlace ?? "page");
const open = ref(false);
const step = ref<"ask" | "preview">("ask");
let removed: FigshareListField[] = [];
let resolveAsk: ((removed: FigshareListField[] | null) => void) | null = null;

const FIELDS: Record<
  FigshareLimitField,
  { one: string; many: string; over: string; rule?: string; tip?: string }
> = {
  title: {
    one: "title",
    many: "titles",
    over: `a title longer than ${FIGSHARE_TITLE_MAX.toLocaleString("en-US")} characters`,
  },
  description: {
    one: "description",
    many: "descriptions",
    over: `a description longer than ${FIGSHARE_DESCRIPTION_MAX.toLocaleString("en-US")} characters`,
  },
  authors: {
    one: "author",
    many: "authors",
    over: `more than ${FIGSHARE_AUTHORS_MAX} authors`,
    rule: `Figshare allows ${FIGSHARE_AUTHORS_MAX} authors per poster. We would keep the first ${FIGSHARE_AUTHORS_MAX}, in their current order, and delete the authors below.`,
    tip: `Need to keep someone on this list? Close this and move them into the first ${FIGSHARE_AUTHORS_MAX} authors.`,
  },
  affiliations: {
    one: "affiliation",
    many: "affiliations",
    over: `authors with more than ${FIGSHARE_AFFILIATIONS_MAX} affiliations`,
    rule: `Figshare allows ${FIGSHARE_AFFILIATIONS_MAX} affiliations per author. We would keep each author's first ${FIGSHARE_AFFILIATIONS_MAX} and delete the affiliations below.`,
    tip: "The authors themselves stay. Want to keep one of these? Close this and delete a different affiliation from that author first.",
  },
  keywords: {
    one: "keyword",
    many: "keywords",
    over: `more than ${FIGSHARE_KEYWORDS_MAX} keywords`,
    rule: `Figshare allows ${FIGSHARE_KEYWORDS_MAX} keywords per poster. We would keep the first ${FIGSHARE_KEYWORDS_MAX} and delete the keywords below.`,
    tip: "Want to keep one of these? Close this and delete a less important keyword first.",
  },
  funding: {
    one: "funding entry",
    many: "funding entries",
    over: `more than ${FIGSHARE_FUNDING_MAX} funding entries`,
    rule: `Figshare allows ${FIGSHARE_FUNDING_MAX} funding entries per poster. We would keep the first ${FIGSHARE_FUNDING_MAX} and delete the entries below.`,
    tip: "Some funders require you to list them, so check these carefully.",
  },
};

const sections = computed(() =>
  [...FIGSHARE_TEXT_FIELDS, ...FIGSHARE_LIST_FIELDS].flatMap((field) => {
    const groups = props.posters.flatMap((poster) =>
      (poster.extras ?? [])
        .filter((extra) => extra.field === field)
        .map((extra) => ({
          title: [poster.name, extra.author].filter(Boolean).join(" – "),
          items: extra.items,
        })),
    );
    const count = groups.reduce((sum, group) => sum + group.items.length, 0);

    return count > 0
      ? [
          {
            field,
            groups,
            count,
            label: `${count} ${count === 1 ? FIELDS[field].one : FIELDS[field].many}`,
          },
        ]
      : [];
  }),
);

const current = computed(() => sections.value[0]);
const isText = computed(() =>
  (FIGSHARE_TEXT_FIELDS as readonly string[]).includes(
    current.value?.field ?? "",
  ),
);

const title = computed(() => {
  if (!current.value) return "Metadata above Figshare limits";

  const { field } = current.value;

  return step.value === "preview"
    ? `Preview: extra ${FIELDS[field].many}`
    : `Figshare's ${field.replace(/s$/, "")} limit exceeded`;
});

/** Resolves to the fields that were trimmed, or null to go back and edit. */
function ask(): Promise<FigshareListField[] | null> {
  step.value = "ask";
  removed = [];
  open.value = true;

  return new Promise((resolve) => {
    resolveAsk = resolve;
  });
}

function answer(proceed: boolean) {
  open.value = false;
  resolveAsk?.(proceed ? removed : null);
  resolveAsk = null;
}

/** Deletes the previewed extras, then asks about the next type or continues. */
async function removeCurrent() {
  if (!current.value || isText.value) return;

  const field = current.value.field as FigshareListField;

  removed.push(field);
  emit("remove", [field]);
  await nextTick();

  if (sections.value.length > 0) step.value = "ask";
  else answer(true);
}

const overCount = computed(
  () =>
    props.posters.filter((poster) =>
      poster.extras?.some(({ field }) => field === current.value?.field),
    ).length,
);

const options = computed(() => {
  if (!current.value) return [];

  const { field, groups, count, label } = current.value;
  const { one, many } = FIELDS[field];
  const suggestion =
    groups.length > 1
      ? `${label} in total, from the end of each list`
      : `the last ${count === 1 ? one : label}`;

  const shared = [
    {
      label: "I'm not publishing on Figshare",
      description: `Save and continue. You can disregard ${sections.value.length > 1 ? "these messages" : "this message"}.`,
      select: () => answer(true),
    },
    {
      label: `Edit the metadata on this ${place.value}`,
      description: isText.value
        ? `Close this popup and shorten the ${overCount.value === 1 ? one : many} yourself.`
        : `Close this popup and remove the extra ${many} yourself.`,
      select: () => answer(false),
    },
  ];

  if (isText.value) return shared;

  return [
    ...shared,
    {
      label: `Help me delete the extra ${many}`,
      description: `We'll suggest removing ${suggestion}. You'll be asked to confirm before anything is deleted.`,
      select: () => (step.value = "preview"),
    },
  ];
});

defineExpose({ ask });
</script>

<template>
  <UModal
    :open="open"
    :title="title"
    class="max-w-lg"
    @update:open="(value) => !value && answer(false)"
  >
    <template #body>
      <div v-if="step === 'preview' && current" class="space-y-3 text-sm">
        <p>{{ FIELDS[current.field].rule }}</p>

        <p>{{ FIELDS[current.field].tip }}</p>

        <p class="font-medium">
          This is only a preview. Nothing is deleted until you confirm below.
        </p>

        <div
          :key="current.field"
          tabindex="0"
          role="region"
          :aria-label="`${current.label} over the limit`"
          class="border-default max-h-[30vh] overflow-y-auto overscroll-contain rounded-md border"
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

        <p>
          Deleting changes the poster's metadata everywhere, not just on
          Figshare, and can't be undone once saved.
        </p>
      </div>

      <div v-else-if="step === 'ask' && current" class="space-y-3 text-sm">
        <p>
          {{
            overCount === 1 ? "This poster has" : `${overCount} posters have`
          }}
          {{ FIELDS[current.field].over }}, which is above Figshare's limit.
          <template v-if="isText && overCount === 1">
            It's currently {{ current.groups[0]?.items[0] }}.
          </template>
        </p>

        <ul
          v-if="current.groups.some((group) => group.title)"
          tabindex="0"
          class="divide-default border-default max-h-[30vh] divide-y overflow-y-auto overscroll-contain rounded-md border"
        >
          <li
            v-for="(group, index) in current.groups"
            :key="index"
            class="flex items-center justify-between gap-3 px-3 py-1.5"
          >
            <span class="min-w-0 break-words">{{ group.title }}</span>

            <UBadge
              color="neutral"
              variant="outline"
              size="sm"
              class="shrink-0"
              :label="isText ? group.items[0] : `${group.items.length} extra`"
            />
          </li>
        </ul>

        <p v-if="isText">
          If you plan to publish somewhere other than Figshare (e.g. Zenodo),
          you can continue. Otherwise, the
          {{
            overCount === 1
              ? `${FIELDS[current.field].one} needs`
              : `${FIELDS[current.field].many} need`
          }}
          to be shortened first.
        </p>

        <p v-else>
          If you plan to publish somewhere other than Figshare (e.g. Zenodo),
          you can continue. Otherwise, the extra
          {{ FIELDS[current.field].many }} need to be removed first.
        </p>
      </div>
    </template>

    <template #footer>
      <div v-if="step === 'ask'" class="flex w-full flex-col gap-2">
        <UButton
          v-for="option in options"
          :key="option.label"
          block
          color="neutral"
          variant="outline"
          class="flex-col items-start gap-0.5 px-3 py-2 text-left whitespace-normal"
          @click="option.select"
        >
          <span class="text-primary font-medium">{{ option.label }}</span>

          <span class="text-muted text-xs font-normal">
            {{ option.description }}
          </span>
        </UButton>
      </div>

      <div v-else class="flex w-full justify-between gap-3">
        <UButton variant="ghost" label="Back" @click="step = 'ask'" />

        <UButton
          color="error"
          :label="`Delete ${current?.label}`"
          @click="removeCurrent"
        />
      </div>
    </template>
  </UModal>
</template>
