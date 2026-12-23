<script lang="ts" setup>
import type { HTMLAttributes } from "vue";
import { cn } from "@inspira-ui/plugins";
import { Motion } from "motion-v";
import { computed, ref } from "vue";

interface FileUploadProps {
  class?: HTMLAttributes["class"];
  multiple?: boolean;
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
  /**
   * `compact` is a plain dashed drop zone with Choose buttons. Picked files show
   * inside it unless `hideFileList` is set (for pages that list them beside it).
   */
  variant?: "default" | "compact";
}

const DEFAULT_DESCRIPTION = "Drag or drop your files here or click to upload";

const props = withDefaults(defineProps<FileUploadProps>(), {
  multiple: false,
  accept: undefined,
  validateFile: undefined,
  title: "Upload file",
  description: DEFAULT_DESCRIPTION,
  hint: undefined,
  hideFileList: false,
  hideRejections: false,
  enableDirectoryPicker: false,
  resolveDroppedFiles: undefined,
  disabled: false,
  disabledMessage: undefined,
  variant: "default",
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

/**
 * dragenter/dragleave also fire when the pointer crosses child elements, so
 * the compact zone counts them to know when a drag has really left it.
 */
const dragDepth = ref(0);
/** The compact zone leaves the description out unless the page passes one. */
const compactDescription = computed(() =>
  props.disabled && props.disabledMessage
    ? props.disabledMessage
    : props.description === DEFAULT_DESCRIPTION
      ? ""
      : props.description,
);
const showInlineFiles = computed(
  () => !props.hideFileList && files.value.length > 0,
);

function fileIcon(file: File) {
  if (file.type === "application/pdf") return "i-lucide-file-text";
  if (file.type.startsWith("image/")) return "i-lucide-file-image";

  return "i-lucide-file";
}

const isDragging = computed(() => dragDepth.value > 0);

function handleCompactDragEnter() {
  if (props.disabled) return;
  dragDepth.value += 1;
}

function handleCompactDragLeave() {
  dragDepth.value = Math.max(0, dragDepth.value - 1);
}

function handleCompactDrop(e: DragEvent) {
  dragDepth.value = 0;
  handleDrop(e);
}

function handleCompactKeydown(e: KeyboardEvent) {
  if (e.target !== e.currentTarget) return;
  e.preventDefault();
  handleClick();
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
      v-if="variant === 'compact'"
      role="button"
      :tabindex="disabled ? -1 : 0"
      :aria-disabled="disabled || undefined"
      :aria-label="
        compactDescription ? `${title}. ${compactDescription}` : title
      "
      :class="
        cn(
          '@container flex h-full w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors outline-none',
          'focus-visible:ring-primary focus-visible:ring-2 focus-visible:ring-offset-2',
          disabled
            ? 'border-default cursor-not-allowed opacity-60'
            : isDragging
              ? 'border-primary bg-primary/5 cursor-copy'
              : 'border-accented hover:border-primary/60 hover:bg-elevated/50 cursor-pointer',
          $props.class,
        )
      "
      @click="handleClick"
      @keydown.enter="handleCompactKeydown"
      @keydown.space="handleCompactKeydown"
      @dragenter.prevent="handleCompactDragEnter"
      @dragover.prevent
      @dragleave="handleCompactDragLeave"
      @drop.prevent="handleCompactDrop"
    >
      <input
        ref="fileInputRef"
        type="file"
        class="hidden"
        :multiple="multiple"
        :accept="accept"
        @click.stop
        @change="onFileChange"
      />

      <input
        v-if="enableDirectoryPicker"
        ref="folderInputRef"
        type="file"
        class="hidden"
        multiple
        webkitdirectory
        @click.stop
        @change="onFileChange"
      />

      <template v-if="showInlineFiles && !isDragging && !dropResolving">
        <UiScrollBox class="w-full max-w-lg" viewport-class="max-h-56">
          <ul class="space-y-2" @click.stop>
            <li
              v-for="(file, idx) in files"
              :key="`file-${idx}-${file.name}`"
              class="bg-default border-default flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left shadow-xs"
            >
              <div
                class="bg-elevated text-muted flex size-9 shrink-0 items-center justify-center rounded-md"
              >
                <UIcon :name="fileIcon(file)" class="size-5" />
              </div>

              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-medium" :title="file.name">
                  {{ file.name }}
                </p>

                <p class="text-muted text-xs tabular-nums">
                  {{ formatFileSize(file.size) }}
                </p>
              </div>

              <UButton
                v-if="!multiple"
                color="neutral"
                variant="outline"
                size="sm"
                icon="i-lucide-refresh-cw"
                aria-label="Replace file"
                :disabled="disabled"
                @click.stop="handleClick"
              >
                <span class="hidden @md:inline">Replace</span>
              </UButton>

              <UButton
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-lucide-x"
                :aria-label="`Remove ${file.name}`"
                :disabled="disabled"
                @click.stop="removeFile(idx)"
              />
            </li>
          </ul>
        </UiScrollBox>

        <UButton
          v-if="multiple && !disabled"
          color="neutral"
          variant="outline"
          size="sm"
          class="mt-3"
          icon="i-lucide-plus"
          label="Add more files"
          @click.stop="handleClick"
        />
      </template>

      <template v-else>
        <div
          class="flex size-12 items-center justify-center rounded-full transition-colors"
          :class="
            isDragging ? 'bg-primary/15 text-primary' : 'bg-elevated text-muted'
          "
        >
          <UIcon
            :name="
              dropResolving ? 'i-lucide-loader-circle' : 'i-lucide-cloud-upload'
            "
            class="size-6"
            :class="dropResolving && 'animate-spin'"
          />
        </div>

        <p class="text-highlighted mt-4 text-base font-semibold">
          {{
            dropResolving
              ? "Reading files…"
              : isDragging
                ? "Drop to upload"
                : title
          }}
        </p>

        <p v-if="compactDescription" class="text-muted mt-1 max-w-sm text-sm">
          {{ compactDescription }}
        </p>

        <div
          v-if="!disabled"
          class="mt-5 flex flex-wrap items-center justify-center gap-2"
        >
          <UButton
            color="primary"
            icon="i-lucide-file-plus"
            :label="multiple ? 'Choose files' : 'Choose file'"
            :disabled="dropResolving"
            @click.stop="handleClick"
          />

          <UButton
            v-if="enableDirectoryPicker"
            color="neutral"
            variant="outline"
            icon="i-lucide-folder-open"
            label="Choose folder"
            :disabled="dropResolving"
            @click.stop="handleFolderClick"
          />
        </div>
      </template>

      <p
        v-if="hint && !showInlineFiles"
        class="text-dimmed mt-4 max-w-md text-xs"
      >
        {{ hint }}
      </p>

      <ul
        v-if="rejections.length && !hideRejections"
        class="mt-4 w-full max-w-sm space-y-1 text-left"
        @click.stop
      >
        <li
          v-for="rejected in rejections"
          :key="`rejected-${rejected.name}`"
          class="text-error flex items-start gap-1.5 text-xs"
        >
          <UIcon name="i-lucide-circle-alert" class="mt-px size-3.5 shrink-0" />

          <span class="min-w-0">
            <span class="font-medium break-all">{{ rejected.name }}</span
            >:
            {{ rejected.reason }}
          </span>
        </li>
      </ul>
    </div>

    <div
      v-else
      :class="cn(`w-full`, $props.class)"
      @dragover.prevent="handleEnter"
      @dragleave="handleLeave"
      @drop.prevent="handleDrop"
      @mouseover="handleEnter"
      @mouseleave="handleLeave"
    >
      <div
        class="group/file relative block w-full overflow-hidden rounded-lg p-10"
        :class="disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'"
        :aria-disabled="disabled || undefined"
        @click="handleClick"
      >
        <input
          ref="fileInputRef"
          type="file"
          class="hidden"
          :multiple="multiple"
          :accept="accept"
          @click.stop
          @change="onFileChange"
        />

        <input
          v-if="enableDirectoryPicker"
          ref="folderInputRef"
          type="file"
          class="hidden"
          multiple
          webkitdirectory
          @click.stop
          @change="onFileChange"
        />

        <!-- Grid pattern -->
        <div
          class="pointer-events-none absolute inset-0 mask-[radial-gradient(ellipse_at_center,white,transparent)]"
        >
          <slot />
        </div>

        <!-- Content -->
        <div class="flex flex-col items-center justify-center">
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

          <div
            class="relative mx-auto w-full max-w-xl space-y-4"
            :class="hideFileList ? 'mt-4' : multiple ? 'mt-6' : 'mt-10'"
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

            <template v-if="!files.length">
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

    <template v-if="variant === 'compact'" #fallback>
      <div
        :class="
          cn(
            'border-accented h-full w-full rounded-xl border-2 border-dashed',
            $props.class,
          )
        "
        aria-hidden="true"
      />
    </template>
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
