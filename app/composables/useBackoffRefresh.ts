import type { WatchSource } from "vue";
import { useDocumentVisibility, useEventListener } from "@vueuse/core";

type BackoffRefreshOptions = {
  /** Waits between refreshes, in seconds. The last one repeats. */
  steps?: number[];
  /** Stop refreshing after this long without the user doing anything. */
  stopAfterIdleMs?: number;
  /** Changes whenever fresh data arrives, from this or any other refresh. */
  fetched: WatchSource<unknown>;
  /** True while a request is already in flight. */
  pending?: () => boolean;
};

const DEFAULT_STEPS = [15, 30, 60, 120, 300];
const DEFAULT_STOP_AFTER_IDLE_MS = 30 * 60_000;

/**
 * Refreshes data on a schedule that slows down the longer the page sits
 * untouched: soon after it loads, then less and less often, then not at all.
 * It pauses while the tab is hidden, and any clicking, typing or coming back
 * to the tab starts the schedule over (refreshing at once if the data is old).
 */
export function useBackoffRefresh(
  refresh: () => Promise<unknown>,
  options: BackoffRefreshOptions,
) {
  const steps = options.steps?.length ? options.steps : DEFAULT_STEPS;
  const stopAfterIdleMs = options.stopAfterIdleMs ?? DEFAULT_STOP_AFTER_IDLE_MS;
  const firstStepMs = steps[0]! * 1000;

  let stepIndex = 0;
  let lastFetchedAt = Date.now();
  let lastActivityAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = false;
  let ticking = false;

  const visibility = useDocumentVisibility();

  function clearTimer() {
    if (timer) clearTimeout(timer);
    timer = undefined;
  }

  function schedule() {
    clearTimer();
    if (!active || visibility.value === "hidden") return;
    if (Date.now() - lastActivityAt > stopAfterIdleMs) return;

    const waitMs = steps[Math.min(stepIndex, steps.length - 1)]! * 1000;
    const dueIn = Math.max(0, lastFetchedAt + waitMs - Date.now());
    timer = setTimeout(tick, dueIn);
  }

  async function tick() {
    timer = undefined;
    ticking = true;
    try {
      if (!options.pending?.()) await refresh();
    } catch {
      // A failed refresh keeps the data on screen; the next one tries again.
    } finally {
      ticking = false;
    }
    stepIndex += 1;
    lastFetchedAt = Date.now();
    schedule();
  }

  /** The user is here: start the schedule over. */
  function onActivity(refreshIfStale: boolean) {
    lastActivityAt = Date.now();
    if (ticking) {
      // The refresh under way reschedules from the start when it lands.
      stepIndex = -1;

      return;
    }

    const restart = stepIndex > 0 || !timer;
    stepIndex = 0;

    if (refreshIfStale && Date.now() - lastFetchedAt >= firstStepMs) {
      clearTimer();
      // tick() moves this up to the first step once the refresh lands.
      stepIndex = -1;
      void tick();

      return;
    }

    if (restart) schedule();
  }

  watch(options.fetched, () => {
    lastFetchedAt = Date.now();
  });

  watch(visibility, (state) => {
    if (state === "hidden") {
      clearTimer();
    } else {
      onActivity(true);
    }
  });

  // Passive and coarse on purpose: these only reset the clock.
  useEventListener("focus", () => onActivity(true), { passive: true });
  useEventListener("pointerdown", () => onActivity(false), { passive: true });
  useEventListener("keydown", () => onActivity(false), { passive: true });

  onMounted(() => {
    active = true;
    lastFetchedAt = Date.now();
    lastActivityAt = Date.now();
    schedule();
  });

  onBeforeUnmount(() => {
    active = false;
    clearTimer();
  });
}
