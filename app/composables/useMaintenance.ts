import {
  resolveFigshareMode,
  resolveZenodoMaintenance,
  type ActiveMaintenance,
  type FigshareSiteState,
  type MaintenanceKey,
} from "#shared/utils/maintenance";

/**
 * Which workflows an admin has paused. Shared across every consumer on a page
 * through a single keyed fetch, similar to how `feedbackOpen` is shared.
 */
export function useMaintenance() {
  const { data, refresh, status } = useFetch<{
    active: ActiveMaintenance[];
    figshare?: FigshareSiteState;
  }>("/api/maintenance", {
    key: "maintenance",
    default: () => ({ active: [] }),
  });

  const active = computed(() => data.value?.active ?? []);

  const entryFor = (key: MaintenanceKey) =>
    active.value.find((entry) => entry.key === key) ?? null;

  const isActive = (key: MaintenanceKey) => entryFor(key) !== null;

  const messageFor = (key: MaintenanceKey) => entryFor(key)?.message ?? "";

  // The two Zenodo sign-in switches read as one mode, and Zenodo is off when
  // both are paused.
  const zenodo = computed(() => resolveZenodoMaintenance(active.value));

  // What Figshare does on this site, from the server, which also knows whether
  // this is a test site. The switches alone are only a fallback.
  const figshare = computed(() => data.value?.figshare ?? null);

  const figshareMode = computed(
    () => figshare.value?.mode ?? resolveFigshareMode(active.value),
  );

  return {
    active,
    entryFor,
    isActive,
    messageFor,
    zenodo,
    figshare,
    figshareMode,
    refresh,
    status,
  };
}
