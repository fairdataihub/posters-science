<script setup lang="ts">
import { PLATFORM_EXPECTATIONS } from "~/utils/sheetFormats";

const open = defineModel<boolean>("open", { default: false });
const emit = defineEmits<{ send: [] }>();

function send() {
  open.value = false;
  emit("send");
}
</script>

<template>
  <USlideover
    v-model:open="open"
    title="Supported worksheets"
    description="Add one of these with your posters and we fill in each poster's details from it. A worksheet is optional."
    :ui="{ content: 'w-full sm:max-w-2xl' }"
  >
    <template #body>
      <div class="space-y-4">
        <section
          v-for="format in PLATFORM_EXPECTATIONS"
          :key="format.label"
          class="border-default rounded-lg border"
        >
          <div
            class="border-default flex items-center gap-3 border-b px-4 py-3"
          >
            <UIcon
              name="i-lucide-file-spreadsheet"
              class="text-muted size-5 shrink-0"
            />

            <div>
              <h3 class="text-sm font-semibold">{{ format.label }}</h3>

              <p class="text-muted text-xs">{{ format.description }}</p>
            </div>
          </div>

          <dl class="divide-default divide-y px-4 text-xs">
            <div class="grid gap-2 py-3 sm:grid-cols-[110px_minmax(0,1fr)]">
              <dt class="text-muted font-medium">Add</dt>

              <dd class="min-w-0 space-y-2">
                <div
                  class="grid gap-2"
                  :class="format.fileOptions.length > 1 ? 'sm:grid-cols-2' : ''"
                >
                  <div
                    v-for="option in format.fileOptions"
                    :key="option.kind"
                    class="border-default bg-elevated/50 rounded-md border p-2.5"
                  >
                    <p class="font-medium">{{ option.label }}</p>

                    <ul class="mt-1 space-y-1">
                      <li
                        v-for="file in option.files"
                        :key="file.name"
                        class="flex flex-wrap items-center justify-between gap-x-2"
                      >
                        <span class="font-mono break-all">{{ file.name }}</span>

                        <span
                          :class="
                            file.required
                              ? 'text-primary font-medium'
                              : 'text-muted'
                          "
                          >{{ file.required ? "Required" : "Optional" }}</span
                        >
                      </li>
                    </ul>
                  </div>
                </div>

                <p v-if="format.fileRule" class="text-muted">
                  {{ format.fileRule }}
                </p>
              </dd>
            </div>

            <div class="grid gap-2 py-3 sm:grid-cols-[110px_minmax(0,1fr)]">
              <dt class="text-muted font-medium">Columns we need</dt>

              <dd>
                <div class="flex flex-wrap gap-1">
                  <UBadge
                    v-for="column in format.columns"
                    :key="column"
                    color="neutral"
                    variant="subtle"
                    size="sm"
                    class="font-mono"
                    >{{ column }}</UBadge
                  >
                </div>

                <p class="text-muted mt-1">
                  Extra columns are fine. Header case doesn't matter.
                </p>
              </dd>
            </div>

            <div
              v-for="item in [
                { label: 'We fill in', text: format.fills },
                { label: 'Links rows to posters', text: format.links },
                { label: 'Good to know', text: format.note },
              ]"
              :key="item.label"
              class="grid gap-2 py-3 sm:grid-cols-[110px_minmax(0,1fr)]"
            >
              <dt class="text-muted font-medium">{{ item.label }}</dt>

              <dd>{{ item.text }}</dd>
            </div>
          </dl>
        </section>

        <section
          class="border-default flex flex-wrap items-start gap-3 rounded-lg border p-4"
        >
          <UIcon name="i-lucide-send" class="text-muted size-5 shrink-0" />

          <div class="min-w-0 flex-1">
            <h3 class="text-sm font-semibold">Another platform</h3>

            <p class="text-muted mt-1 text-xs">
              Send us its export, a few details and why you need it supported.
              We reply within 7 days and this batch waits until then. Or
              continue without a worksheet.
            </p>
          </div>

          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            label="Send it to us"
            @click="send"
          />
        </section>

        <UAlert
          color="info"
          variant="subtle"
          icon="i-lucide-lightbulb"
          title="Most exact link, on any platform:"
          description="Add a column with each poster's file name."
        />
      </div>
    </template>
  </USlideover>
</template>
