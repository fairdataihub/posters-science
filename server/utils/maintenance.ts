import {
  FIGSHARE_TEST_SITE_LIVE_KEY,
  isMaintenanceKey,
  resolveMaintenanceMessage,
  resolveZenodoMaintenance,
  type ActiveMaintenance,
  type MaintenanceKey,
} from "#shared/utils/maintenance";

// Admins toggle these from /admin, so the hot upload and publish paths would
// otherwise pay for an extra query on every request. The cache is per process:
// on a multi instance deploy a toggle takes up to CACHE_TTL_MS to reach every
// instance, which is fine for a maintenance switch.
const CACHE_TTL_MS = 10_000;

let cache: {
  at: number;
  active: ActiveMaintenance[];
  figshareTestSiteLive: boolean;
} | null = null;

// Bumped on every save, so a read that started before the save can't put its
// older switches back into the cache after it was cleared.
let generation = 0;

export function invalidateMaintenanceCache() {
  cache = null;
  generation += 1;
}

async function loadSwitches() {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache;
  }

  const startedAt = generation;
  const rows = await prisma.maintenanceFlag.findMany({
    where: { enabled: true },
    select: { key: true, message: true, enabledAt: true },
  });

  const active = rows.flatMap<ActiveMaintenance>((row) => {
    // Only maintenance keys block anything. A key retired from the code but
    // left in the database doesn't, and neither does the Figshare test site
    // switch, which is read on its own below.
    if (!isMaintenanceKey(row.key)) return [];

    return [
      {
        key: row.key,
        message: resolveMaintenanceMessage(row.key, row.message),
        usesDefaultMessage: !row.message.trim(),
        since: row.enabledAt?.toISOString() ?? null,
      },
    ];
  });

  const loaded = {
    at: Date.now(),
    active,
    figshareTestSiteLive: rows.some(
      (row) => row.key === FIGSHARE_TEST_SITE_LIVE_KEY,
    ),
  };

  if (startedAt === generation) cache = loaded;

  return loaded;
}

export async function getActiveMaintenance(): Promise<ActiveMaintenance[]> {
  return (await loadSwitches()).active;
}

/**
 * An admin picked Live for Figshare on a site that isn't production. Only
 * read where isFigshareDraftOnly is true, see figshareDraftReason.
 */
export async function isFigshareTestSiteLive() {
  return (await loadSwitches()).figshareTestSiteLive;
}

export async function isUnderMaintenance(key: MaintenanceKey) {
  const active = await getActiveMaintenance();

  return active.some((entry) => entry.key === key);
}

/**
 * Throws 503 with the admin authored message when the workflow is paused.
 * Call it straight after the session check, before any external work.
 */
export async function assertNotInMaintenance(key: MaintenanceKey) {
  const active = await getActiveMaintenance();
  const match = active.find((entry) => entry.key === key);

  if (match) {
    throw createError({
      statusCode: 503,
      statusMessage: match.message,
      data: { maintenance: key, message: match.message },
    });
  }
}

/**
 * Throws 503 while Zenodo is off, which is when both Zenodo sign-in switches
 * are paused (see resolveZenodoMaintenance). Guards publishing as well as
 * connecting, so users who are already connected are stopped too.
 */
export async function assertZenodoNotOff() {
  const { off } = resolveZenodoMaintenance(await getActiveMaintenance());

  if (off) {
    throw createError({
      statusCode: 503,
      statusMessage: off.message,
      data: { maintenance: "zenodo", message: off.message },
    });
  }
}
