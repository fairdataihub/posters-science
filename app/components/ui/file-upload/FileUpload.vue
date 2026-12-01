<script lang="ts" setup>
import type { HTMLAttributes } from "vue";
import { cn } from "@inspira-ui/plugins";
import { Motion } from "motion-v";
import { ref } from "vue";

interface FileUploadProps {
  class?: HTMLAttributes["class"];
  multiple?: boolean;
  /** Compact upload row with explicit file and folder buttons. */
  compact?: boolean;
  /**
   * Native file picker filter. Drag and drop ignores `accept`, so always pair it
   * with `validateFile` to actually keep unsupported files out.
   */
  accept?: string;
  /** Returns a reason the file is rejected, or null when it is allowed. */
  validateFile?: (file: File) => string | null;
  /** Primary line in the drop zone. */
  title?: string;
  /** Secondary line (drag/drop instruction). */
  description?: string;
  /** Helper text under the drop zone, such as accepted types and size limit. */
  hint?: string;
  /** When true, selected files are not listed inside the drop zone (show them elsewhere). */
  hideFileList?: boolean;
  /** When true, rejected files are not shown inside the drop zone. */
  hideRejections?: boolean;
  /** When true, show a control to pick a folder (`webkitdirectory`). */
  enableDirectoryPicker?: boolean;
  /**
   * Expand drag-and-drop into individual files (e.g. folders and archives).
   * The native `files` list alone cannot represent a dropped directory tree.
   */
  resolveDroppedFiles?: (dataTransfer: DataTransfer) => Promise<File[]>;
  /** When true, the drop zone is locked: clicks and drops are ignored. */
  disabled?: boolean;
  /** Shown in place of the description while disabled (e.g. what to do first). */
  disabledMessage?: string;
}

const props = withDefaults(defineProps<FileUploadProps>(), {
  multiple: false,
  compact: false,
  accept: undefined,
  validateFile: undefined,
  title: "Upload file",
  description: "Drag or drop your files here or click to upload",
  hint: undefined,
  hideFileList: false,
  hideRejections: false,
  enableDirectoryPicker: false,
  resolveDroppedFiles: undefined,
  disabled: false,
  disabledMessage: undefined,
});

const emit = defineEmits<{
  (e: "onChange", files: File[]): void;
  (e: "onReject", rejections: { file: File; reason: string }[]): void;
  /** A click or drop on the locked zone, so the page can point at what's missing. */
  (e: "onDisabledInteraction"): void;
}>();

const fileInputRef = ref<HTMLInputElement | null>(null);
const folderInputRef = ref<HTMLInputElement | null>(null);
const dropResolving = ref(false);
const files = ref<File[]>([]);
const isActive = ref<boolean>(false);
const rejections = ref<{ name: string; reason: string }[]>([]);

function handleFileChange(newFiles: File[]) {
  const accepted: File[] = [];
  const rejected: { file: File; reason: string }[] = [];

  for (const file of newFiles) {
    const reason = props.validateFile?.(file) ?? null;
    if (reason) {
      rejected.push({ file, reason });
    } else {
      accepted.push(file);
    }
  }

  rejections.value = rejected.map(({ file, reason }) => ({
    name: file.name,
    reason,
  }));

  if (rejected.length) emit("onReject", rejected);

  // Keep a previously accepted selection when every new file was rejected so a
  // mistaken drop does not silently clear a valid file.
  if (!accepted.length) return;

  if (props.multiple) {
    files.value = [...files.value, ...accepted];
  } else {
    files.value = [accepted[0]!];
  }
  emit("onChange", files.value);
}

function removeFile(index: number) {
  files.value = files.value.filter((_, i) => i !== index);
  rejections.value = [];
  emit("onChange", files.value);
  if (fileInputRef.value) fileInputRef.value.value = "";
}

/** 512 B, 14 KB, 2.4 MB: small files don't read as 0.00 MB. */
function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.files) return;
  handleFileChange(Array.from(input.files));
  // Clear the input so the same file can be picked again after a rejection.
  input.value = "";
}

function handleClick() {
  if (props.disabled) {
    emit("onDisabledInteraction");

    return;
  }
  fileInputRef.value?.click();
}

function handleFolderClick(event: MouseEvent) {
  event.stopPropagation();
  if (props.disabled) {
    emit("onDisabledInteraction");

    return;
  }
  folderInputRef.value?.click();
}

function handleEnter() {
  if (props.disabled) return;
  isActive.value = true;
}
function handleLeave() {
  isActive.value = false;
}
function handleDrop(e: DragEvent) {
  isActive.value = false;
  if (props.disabled) {
    emit("onDisabledInteraction");

    return;
  }
  if (!e.dataTransfer) return;

  void (async () => {
    dropResolving.value = true;
    try {
      const droppedFiles = props.resolveDroppedFiles
        ? await props.resolveDroppedFiles(e.dataTransfer!)
        : [...(e.dataTransfer?.files ?? [])];
      if (droppedFiles.length) handleFileChange(droppedFiles);
    } finally {
      dropResolving.value = false;
    }
  })();
}

function clearFiles() {
  files.value = [];
  rejections.value = [];
  if (fileInputRef.value) fileInputRef.value.value = "";
  if (folderInputRef.value) folderInputRef.value.value = "";
  emit("onChange", []);
}

defineExpose({ clearFiles });
</script>

<template>
  <ClientOnly>
    <div
      :class="cn(`w-full`, $props.class)"
      @dragover.prevent="handleEnter"
      @dragleave="handleLeave"
      @drop.prevent="handleDrop"
      @mouseover="handleEnter"
      @mouseleave="handleLeave"
    >
      <div
        class="group/file relative block w-full overflow-hidden rounded-lg"
        :class="[
          compact
            ? 'border-default bg-elevated/40 border border-dashed p-4 sm:p-5'
            : 'p-10',
          disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
        ]"
        :aria-disabled="disabled || undefined"
        @click="handleClick"
      >
        <input
          ref="fileInputRef"
          type="file"
          class="hidden"
          :multiple="multiple"
          :accept="accept"
          @change="onFileChange"
        />

        <input
          v-if="enableDirectoryPicker"
          ref="folderInputRef"
          type="file"
          class="hidden"
          multiple
          webkitdirectory
          @change="onFileChange"
        />

        <!-- Grid pattern -->
        <div
          v-if="!compact"
          class="pointer-events-none absolute inset-0 mask-[radial-gradient(ellipse_at_center,white,transparent)]"
        >
          <slot />
        </div>

        <!-- Content -->
        <div
          :class="
            compact
              ? 'flex flex-col'
              : 'flex flex-col items-center justify-center'
          "
        >
          <div
            v-if="compact"
            class="relative z-20 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4"
          >
            <UIcon
              name="i-lucide-upload"
              class="text-muted hidden size-5 shrink-0 sm:block"
            />

            <div class="min-w-0 flex-1">
              <p class="text-highlighted text-sm font-medium">{{ title }}</p>

              <p class="text-muted mt-1 text-xs">
                {{
                  disabled && disabledMessage ? disabledMessage : description
                }}
              </p>

              <p
                v-if="dropResolving"
                class="text-muted mt-1 text-xs"
                aria-live="polite"
              >
                Reading dropped files…
              </p>
            </div>

            <div class="flex shrink-0 flex-wrap gap-2">
              <UButton
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-lucide-file-plus"
                label="Browse files"
                :disabled="disabled"
                @click.stop="handleClick"
              />

              <UButton
                v-if="enableDirectoryPicker"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-lucide-folder-open"
                label="Select folder"
                :disabled="disabled"
                @click="handleFolderClick"
              />
            </div>
          </div>

          <template v-else>
            <p
              class="relative z-20 font-sans text-base font-bold text-neutral-700 dark:text-neutral-300"
            >
              {{ title }}
            </p>

            <p
              class="relative z-20 mt-2 max-w-lg text-center font-sans text-base font-normal text-neutral-400 dark:text-neutral-400"
            >
              {{ disabled && disabledMessage ? disabledMessage : description }}
            </p>

            <p
              v-if="hint"
              class="relative z-20 mt-1 font-sans text-sm font-normal text-neutral-400 dark:text-neutral-500"
            >
              {{ hint }}
            </p>

            <p
              v-if="enableDirectoryPicker && !disabled"
              class="relative z-30 mt-3 font-sans text-sm text-neutral-500 dark:text-neutral-400"
            >
              <button
                type="button"
                class="text-primary font-medium underline-offset-2 hover:underline"
                @click.stop="handleFolderClick"
              >
                Select a folder
              </button>

              <span> or drop a folder or archive here.</span>
            </p>

            <p
              v-if="dropResolving"
              class="relative z-20 mt-2 text-sm text-neutral-500 dark:text-neutral-400"
            >
              Reading dropped files…
            </p>
          </template>

          <div v-if="$slots.footer" class="relative z-30 w-full" @click.stop>
            <slot name="footer" />
          </div>

          <div
            class="relative mx-auto w-full max-w-xl space-y-4"
            :class="
              compact ? '' : hideFileList ? 'mt-4' : multiple ? 'mt-6' : 'mt-10'
            "
          >
            <!-- Several files: one short row each, scrolling past a few -->
            <div
              v-if="multiple && files.length && !hideFileList"
              class="relative z-40 overflow-hidden rounded-md border border-gray-200 bg-white text-left shadow-sm dark:border-neutral-800 dark:bg-neutral-900"
              @click.stop
            >
              <p
                class="border-b border-gray-200 px-3 py-2 text-xs font-medium text-neutral-500 dark:border-neutral-800 dark:text-neutral-400"
              >
                {{ files.length }} {{ files.length === 1 ? "file" : "files" }}
                added
              </p>

              <ul
                class="max-h-64 divide-y divide-gray-100 overflow-y-auto dark:divide-neutral-800"
              >
                <li
                  v-for="(file, idx) in files"
                  :key="`file-${idx}-${file.name}`"
                  class="flex items-center gap-3 px-3 py-2"
                >
                  <Icon
                    name="heroicons:document-text-20-solid"
                    class="shrink-0 text-neutral-400"
                    size="16"
                  />

                  <span
                    class="min-w-0 flex-1 truncate text-sm text-neutral-700 dark:text-neutral-300"
                    :title="file.name"
                  >
                    {{ file.name }}
                  </span>

                  <span
                    class="shrink-0 text-xs text-neutral-500 tabular-nums dark:text-neutral-400"
                  >
                    {{ formatFileSize(file.size) }}
                  </span>

                  <button
                    type="button"
                    class="shrink-0 rounded p-1 text-neutral-400 transition-colors hover:bg-gray-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                    :aria-label="`Remove ${file.name}`"
                    @click.stop="removeFile(idx)"
                  >
                    <Icon name="heroicons:x-mark-20-solid" size="16" />
                  </button>
                </li>
              </ul>
            </div>

            <Motion
              v-for="(file, idx) in multiple ? [] : files"
              v-show="!hideFileList"
              :key="`file-${idx}`"
              :initial="{ opacity: 0, scaleX: 0 }"
              :animate="{ opacity: 1, scaleX: 1 }"
              class="relative z-40 mx-auto flex w-full flex-col items-start justify-start overflow-hidden rounded-md bg-white p-4 shadow-sm md:h-24 dark:bg-neutral-900"
            >
              <div class="flex w-full items-center justify-between gap-4">
                <Motion
                  as="p"
                  :initial="{ opacity: 0 }"
                  :animate="{ opacity: 1 }"
                  class="max-w-xs truncate text-base text-neutral-700 dark:text-neutral-300"
                >
                  {{ file.name }}
                </Motion>

                <div class="flex shrink-0 items-center gap-2">
                  <Motion
                    as="p"
                    :initial="{ opacity: 0 }"
                    :animate="{ opacity: 1 }"
                    class="shadow-input rounded-lg px-2 py-1 text-sm text-neutral-600 dark:bg-neutral-800 dark:text-white"
                  >
                    {{ (file.size / (1024 * 1024)).toFixed(2) }} MB
                  </Motion>

                  <button
                    type="button"
                    class="rounded p-1 text-neutral-400 transition-colors hover:bg-gray-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
                    @click.stop="removeFile(idx)"
                  >
                    <Icon name="heroicons:x-mark-20-solid" size="16" />
                  </button>
                </div>
              </div>

              <div
                class="mt-2 flex w-full flex-col items-start justify-between text-sm text-neutral-600 md:flex-row md:items-center dark:text-neutral-400"
              >
                <Motion
                  as="p"
                  :initial="{ opacity: 0 }"
                  :animate="{ opacity: 1 }"
                  class="rounded-md bg-gray-100 px-1.5 py-1 text-sm dark:bg-neutral-800"
                >
                  {{ file.type || "unknown type" }}
                </Motion>

                <Motion
                  as="p"
                  :initial="{ opacity: 0 }"
                  :animate="{ opacity: 1 }"
                >
                  modified
                  {{ new Date(file.lastModified).toLocaleDateString() }}
                </Motion>
              </div>
            </Motion>

            <!-- Files the caller refused, e.g. wrong type or too large -->
            <div
              v-for="rejected in rejections"
              v-show="!hideRejections"
              :key="`rejected-${rejected.name}`"
              class="relative z-40 mx-auto flex w-full items-start gap-2 rounded-md border border-red-300 bg-red-50 p-3 text-left dark:border-red-900 dark:bg-red-950/50"
            >
              <Icon
                name="heroicons:exclamation-triangle-20-solid"
                class="mt-0.5 shrink-0 text-red-600 dark:text-red-400"
                size="16"
              />

              <div class="min-w-0">
                <p
                  class="truncate text-sm font-medium text-red-800 dark:text-red-200"
                >
                  {{ rejected.name }}
                </p>

                <p class="text-sm text-red-700 dark:text-red-300">
                  {{ rejected.reason }}
                </p>
              </div>
            </div>

            <template v-if="!files.length && !compact">
              <Motion
                as="div"
                class="relative z-40 mx-auto mt-4 flex h-32 w-full max-w-32 items-center justify-center rounded-md bg-white shadow-[0px_10px_50px_rgba(0,0,0,0.1)] group-hover/file:shadow-2xl dark:bg-neutral-900"
                :initial="{
                  x: 0,
                  y: 0,
                  opacity: 1,
                }"
                :transition="{
                  type: 'spring',
                  stiffness: 300,
                  damping: 20,
                }"
                :animate="
                  isActive
                    ? {
                        x: 20,
                        y: -20,
                        opacity: 0.9,
                      }
                    : {}
                "
              >
                <Icon
                  name="heroicons:arrow-up-tray-20-solid"
                  class="text-neutral-600 dark:text-neutral-400"
                  size="20"
                />
              </Motion>

              <div
                :class="
                  cn(
                    `absolute inset-0 z-30 mx-auto mt-4 flex h-32 w-full max-w-32 items-center justify-center rounded-md border border-dashed border-sky-400 bg-transparent transition-opacity`,
                    isActive && 'opacity-100',
                    !isActive && 'opacity-0',
                  )
                "
              />
            </template>
          </div>
        </div>
      </div>
    </div>
  </ClientOnly>
</template>

<style scoped>
.group-hover\/file\:shadow-2xl:hover {
  box-shadow: 0px 10px 20px rgba(0, 0, 0, 0.25);
}

.transition-opacity {
  transition: opacity 0.3s ease;
}
</style>
