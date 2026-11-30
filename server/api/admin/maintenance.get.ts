import {
  ADMIN_SWITCH_KEYS,
  isMaintenanceKey,
  resolveMaintenanceMessage,
} from "#shared/utils/maintenance";

export default defineEventHandler(async (event) => {
  await requireAdminSession(event);

  const rows = await prisma.maintenanceFlag.findMany({
    where: { key: { in: [...ADMIN_SWITCH_KEYS] } },
    select: {
      key: true,
      enabled: true,
      message: true,
      enabledAt: true,
      updated: true,
      updatedBy: {
        select: {
          id: true,
          givenName: true,
          familyName: true,
          emailAddress: true,
        },
      },
    },
  });

  const byKey = new Map(rows.map((row) => [row.key, row]));

  // Return every key, even ones with no row yet, so the admin panel does not
  // have to fill in defaults itself. No row means the workflow is live.
  const data = ADMIN_SWITCH_KEYS.map((key) => {
    const row = byKey.get(key);

    return {
      key,
      enabled: row?.enabled ?? false,
      message: row?.message ?? "",
      // The Figshare test site switch has no notice of its own.
      previewMessage: isMaintenanceKey(key)
        ? resolveMaintenanceMessage(key, row?.message)
        : "",
      enabledAt: row?.enabledAt ?? null,
      updated: row?.updated ?? null,
      updatedBy: row?.updatedBy ?? null,
    };
  });

  // Outside production Figshare starts at Drafts only, and Live is its own
  // switch, unless publishing goes to figsh.com, where the production rules
  // apply. The panel says whether local users see a notice too.
  return {
    data,
    figshareSiteDraftOnly: isFigshareDraftOnly(),
    figshareSiteLocal: isFigshareLocalSite(),
    figshareProductionApi: publishesToProductionFigshare(),
    figshareApiHost: figshareApiHost(),
  };
});
