<script lang="ts" setup>
import type { HTMLAttributes } from "vue";
import { cn } from "@inspira-ui/plugins";

/**
 * A scrolling area whose scrollbar stays visible while there is more to
 * scroll. Browsers on macOS hide native scrollbars until you scroll (Firefox
 * ignores the CSS that keeps them), so this draws its own.
 */
const props = defineProps<{
  class?: HTMLAttributes["class"];
  /** Classes for the scrolling element, such as its max height. */
  viewportClass?: HTMLAttributes["class"];
}>();

const MIN_THUMB_HEIGHT = 24;
/** Space between the track and the top and bottom edges, in pixels. */
const TRACK_INSET = 4;

const viewportRef = ref<HTMLElement | null>(null);
const contentRef = ref<HTMLElement | null>(null);
const canScroll = ref(false);
const thumbHeight = ref(0);
const thumbTop = ref(0);
const dragging = ref(false);

function trackHeight(viewport: HTMLElement) {
  return viewport.clientHeight - TRACK_INSET * 2;
}

function update() {
  const viewport = viewportRef.value;
  if (!viewport) return;

  const { scrollHeight, clientHeight, scrollTop } = viewport;
  canScroll.value = scrollHeight > clientHeight + 1;
  if (!canScroll.value) return;

  const track = trackHeight(viewport);
  thumbHeight.value = Math.max(
    MIN_THUMB_HEIGHT,
    (track * clientHeight) / scrollHeight,
  );
  thumbTop.value =
    (scrollTop / (scrollHeight - clientHeight)) * (track - thumbHeight.value);
}

let dragStartY = 0;
let dragStartScrollTop = 0;

function onThumbPointerDown(event: PointerEvent) {
  const viewport = viewportRef.value;
  if (!viewport) return;

  event.preventDefault();
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  dragging.value = true;
  dragStartY = event.clientY;
  dragStartScrollTop = viewport.scrollTop;
}

function onThumbPointerMove(event: PointerEvent) {
  const viewport = viewportRef.value;
  if (!dragging.value || !viewport) return;

  const scrollable = viewport.scrollHeight - viewport.clientHeight;
  const thumbTravel = trackHeight(viewport) - thumbHeight.value;
  if (thumbTravel <= 0) return;

  viewport.scrollTop =
    dragStartScrollTop +
    ((event.clientY - dragStartY) * scrollable) / thumbTravel;
}

function onThumbPointerUp() {
  dragging.value = false;
}

/** Clicking the track above or below the thumb scrolls by a page. */
function onTrackPointerDown(event: PointerEvent) {
  const viewport = viewportRef.value;
  if (!viewport || event.target !== event.currentTarget) return;

  const trackTop = (event.currentTarget as HTMLElement).getBoundingClientRect()
    .top;
  const direction = event.clientY - trackTop < thumbTop.value ? -1 : 1;
  viewport.scrollBy({
    top: direction * viewport.clientHeight * 0.9,
    behavior: "smooth",
  });
}

let resizeObserver: ResizeObserver | null = null;

onMounted(() => {
  resizeObserver = new ResizeObserver(update);
  if (viewportRef.value) resizeObserver.observe(viewportRef.value);
  if (contentRef.value) resizeObserver.observe(contentRef.value);
  update();
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
});
</script>

<template>
  <div :class="cn('relative min-h-0', props.class)">
    <div
      ref="viewportRef"
      :class="
        cn(
          'h-full [scrollbar-width:none] overflow-y-auto [&::-webkit-scrollbar]:hidden',
          viewportClass,
        )
      "
      @scroll="update"
    >
      <div ref="contentRef">
        <slot />
      </div>
    </div>

    <div
      v-if="canScroll"
      class="bg-elevated absolute right-1 w-1.5 rounded-full"
      :style="{ top: `${TRACK_INSET}px`, bottom: `${TRACK_INSET}px` }"
      aria-hidden="true"
      @pointerdown="onTrackPointerDown"
    >
      <div
        class="absolute inset-x-0 cursor-grab touch-none rounded-full transition-colors"
        :class="
          dragging
            ? 'cursor-grabbing bg-(--ui-text-muted)'
            : 'bg-(--ui-border-accented) hover:bg-(--ui-text-dimmed)'
        "
        :style="{
          height: `${thumbHeight}px`,
          transform: `translateY(${thumbTop}px)`,
        }"
        @pointerdown="onThumbPointerDown"
        @pointermove="onThumbPointerMove"
        @pointerup="onThumbPointerUp"
        @pointercancel="onThumbPointerUp"
      />
    </div>
  </div>
</template>
