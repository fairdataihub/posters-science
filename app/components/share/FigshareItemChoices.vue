<script setup lang="ts">
import type {
  FigshareCategoryOption,
  FigshareLicenseOption,
} from "#shared/types/figsharePublishForm";

// The categories and license a Figshare item needs, shared by the single
// poster and bulk upload forms.
const props = defineProps<{
  licenses: FigshareLicenseOption[];
  categories: FigshareCategoryOption[];
  categoryHelp?: string;
  licenseHelp?: string;
  disabled?: boolean;
  /** Locks only the license, such as once a bulk batch has a published poster. */
  licenseDisabled?: boolean;
}>();

const categoryIds = defineModel<number[]>("categoryIds", { required: true });
const licenseId = defineModel<number | undefined>("licenseId", {
  required: true,
});

const licenseItems = computed(() =>
  props.licenses.map((license) => ({
    label: license.name,
    value: license.value,
  })),
);

// Figshare's category list holds parents and the categories under them. Only
// selectable ones are offered, with their parent as a hint.
const categoryItems = computed(() => {
  const titles = new Map(
    props.categories.map((entry) => [entry.id, entry.title]),
  );

  return props.categories
    .filter((entry) => entry.selectable)
    .map((entry) => {
      const parent = entry.parentId ? titles.get(entry.parentId) : undefined;

      return {
        label: entry.title,
        value: entry.id,
        ...(parent && { description: parent }),
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
});
</script>

<template>
  <div class="flex max-w-xl flex-col gap-5">
    <UFormField
      label="Categories"
      required
      :help="
        categoryHelp ??
        'Pick the closest fields. Figshare requires at least one.'
      "
    >
      <USelectMenu
        v-model="categoryIds"
        :items="categoryItems"
        value-key="value"
        multiple
        :virtualize="true"
        placeholder="Search categories"
        class="w-full"
        :disabled="disabled"
      />
    </UFormField>

    <UFormField
      label="License"
      required
      :help="
        licenseHelp ??
        'Only the licenses your Figshare account offers are listed.'
      "
    >
      <USelect
        v-model="licenseId"
        :items="licenseItems"
        placeholder="Select a license"
        class="w-full"
        :disabled="disabled || licenseDisabled"
      />
    </UFormField>
  </div>
</template>
