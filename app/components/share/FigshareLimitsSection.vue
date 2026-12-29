<script setup lang="ts">
import type { RouteLocationRaw } from "vue-router";
import {
  FIGSHARE_AFFILIATIONS_MAX,
  FIGSHARE_AUTHORS_MAX,
  FIGSHARE_DESCRIPTION_MAX,
  FIGSHARE_FUNDING_MAX,
  FIGSHARE_KEYWORDS_MAX,
  FIGSHARE_TITLE_MAX,
  type FigshareExtras,
  type FigshareLimitIssue,
} from "#shared/utils/figshareLimits";
import FigshareLimitsModal from "~/components/share/FigshareLimitsModal.vue";

// Posters over Figshare's limits, one issue at a time in the order below.
// Shows nothing when every poster fits.
const props = defineProps<{
  posters: {
    id: number;
    name?: string;
    overLimit: FigshareLimitIssue[];
    extras: FigshareExtras[];
  }[];
  title: string;
  /** Names a poster on each row. */
  batch?: boolean;
  /** The edit page for one poster. */
  editPath: (posterId: number) => RouteLocationRaw;
  disabled?: boolean;
  /** Reloads the posters after a deletion. */
  refresh: () => Promise<void>;
}>();

const emit = defineEmits<{ editAll: [] }>();

const commas = (n: number) => n.toLocaleString("en-US");

const SECTIONS: {
  field: FigshareLimitIssue["field"];
  title: string;
  about: string;
}[] = [
  {
    field: "title",
    title: "Title too long",
    about: `Figshare allows titles of up to ${commas(FIGSHARE_TITLE_MAX)} characters. You'll need to shorten these yourself.`,
  },
  {
    field: "description",
    title: "Description too long",
    about: `Figshare allows descriptions of up to ${commas(FIGSHARE_DESCRIPTION_MAX)} characters. You'll need to shorten these yourself.`,
  },
  {
    field: "keywords",
    title: "Too many keywords",
    about: `Figshare allows ${FIGSHARE_KEYWORDS_MAX} keywords per poster. We can keep the first ${FIGSHARE_KEYWORDS_MAX} and delete the rest.`,
  },
  {
    field: "authors",
    title: "Too many authors",
    about: `Figshare allows ${FIGSHARE_AUTHORS_MAX} authors per poster. We can keep the first ${FIGSHARE_AUTHORS_MAX} and delete the rest.`,
  },
  {
    field: "affiliations",
    title: "Too many affiliations",
    about: `Figshare allows ${FIGSHARE_AFFILIATIONS_MAX} affiliations per author. We can keep each author's first ${FIGSHARE_AFFILIATIONS_MAX} and delete the rest. The authors stay.`,
  },
  {
    field: "funding",
    title: "Too many funding entries",
    about: `Figshare allows ${FIGSHARE_FUNDING_MAX} funding entries per poster. We can keep the first ${FIGSHARE_FUNDING_MAX} and delete the rest.`,
  },
];

const sections = computed(() =>
  SECTIONS.map((section) => ({
    ...section,
    rows: props.posters.flatMap(({ id, name, overLimit, extras }) =>
      overLimit
        .filter(({ field }) => field === section.field)
        .map(({ detail }) => ({
          id,
          name,
          detail,
          extraCount: extras
            .filter(({ field }) => field === section.field)
            .reduce((sum, { items }) => sum + items.length, 0),
        })),
    ),
  })).filter(({ rows }) => rows.length > 0),
);

const current = computed(() => sections.value[0]);
const upNext = computed(() =>
  sections.value
    .slice(1)
    .map(({ title }) => title.toLowerCase())
    .join(", "),
);

const modalOpen = ref(false);
/** The issue the popup was opened for, on one poster or all of them. */
const target = ref<{ field: FigshareLimitIssue["field"]; id?: number }>();

const postersToTrim = computed(() =>
  props.posters
    .filter(
      ({ id }) => target.value?.id === undefined || id === target.value.id,
    )
    .map((poster) => ({
      ...poster,
      extras: poster.extras.filter(
        ({ field }) => field === target.value?.field,
      ),
    })),
);

function remove(field: FigshareLimitIssue["field"], id?: number) {
  target.value = { field, id };
  modalOpen.value = true;
}
</script>

<template>
  <div>
    <div v-if="current" class="mb-6 text-sm">
      <h4 class="flex items-center gap-2 text-base font-semibold">
        <UIcon
          name="i-lucide-triangle-alert"
          class="text-warning size-5 shrink-0"
        />
        {{ title }}
      </h4>

      <p class="mt-2">
        Figshare limits how long titles and descriptions can be, and how many
        authors, affiliations, keywords and funding entries a poster can have.
        Before you publish, you must
        {{
          sections.length > 1
            ? `fix ${sections.length} issues, one at a time.`
            : "fix the issue below."
        }}
      </p>

      <section class="border-accented mt-4 overflow-hidden rounded-md border">
        <div
          class="bg-elevated flex flex-col items-start justify-between gap-3 p-3 sm:flex-row sm:items-center sm:p-4"
        >
          <div>
            <h6 class="text-highlighted font-medium">{{ current.title }}</h6>

            <p class="text-muted mt-1">{{ current.about }}</p>
          </div>

          <div v-if="batch" class="flex shrink-0 flex-wrap gap-2">
            <UButton
              color="neutral"
              variant="outline"
              icon="i-lucide-pencil"
              label="Edit in the spreadsheet"
              :disabled="disabled"
              @click="emit('editAll')"
            />

            <UButton
              v-if="current.rows.some(({ extraCount }) => extraCount > 0)"
              color="neutral"
              variant="outline"
              icon="i-lucide-trash-2"
              label="Fix all"
              :aria-label="`Fix all: ${current.title.toLowerCase()}`"
              :disabled="disabled"
              @click="remove(current.field)"
            />
          </div>
        </div>

        <div
          class="max-h-72 overflow-auto overscroll-contain"
          tabindex="0"
          role="region"
          :aria-label="current.title"
        >
          <!-- Rows stack on phones so the buttons stay in view. -->
          <table class="w-full text-left max-sm:block">
            <thead
              v-if="batch"
              class="bg-default sticky top-0 z-10 max-sm:hidden"
            >
              <tr>
                <th class="px-4 py-2 font-medium">Poster</th>

                <th class="px-4 py-2 font-medium">Amount</th>

                <th class="w-px px-4 py-2 text-center font-medium">Fix</th>
              </tr>
            </thead>

            <tbody class="max-sm:block">
              <tr
                v-for="row in current.rows"
                :key="row.id"
                class="border-default border-t max-sm:block max-sm:py-1"
              >
                <td
                  v-if="batch"
                  class="px-4 py-2 max-sm:block max-sm:px-3 max-sm:py-1"
                >
                  <p class="line-clamp-2 break-words" :title="row.name">
                    {{ row.name }}
                  </p>
                </td>

                <td
                  class="text-muted px-4 py-2 break-words max-sm:block max-sm:px-3 max-sm:py-1"
                >
                  {{ row.detail }}
                </td>

                <td class="px-4 py-2 max-sm:block max-sm:px-3 max-sm:py-1">
                  <div class="flex gap-2 max-sm:flex-wrap sm:justify-end">
                    <UButton
                      size="sm"
                      color="neutral"
                      variant="outline"
                      icon="i-lucide-pencil"
                      label="Edit"
                      :aria-label="`Edit ${row.name ?? 'the poster'}: ${current.title.toLowerCase()}`"
                      :to="editPath(row.id)"
                      :disabled="disabled"
                    />

                    <UButton
                      v-if="row.extraCount > 0"
                      size="sm"
                      color="neutral"
                      variant="outline"
                      icon="i-lucide-trash-2"
                      :label="`Remove ${row.extraCount} extra`"
                      class="min-w-40 justify-center"
                      :disabled="disabled"
                      @click="remove(current.field, row.id)"
                    />
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <p v-if="upNext" class="text-muted mt-3">Up next: {{ upNext }}</p>
    </div>

    <FigshareLimitsModal
      v-model:open="modalOpen"
      :posters="postersToTrim"
      :refresh="refresh"
    />
  </div>
</template>
