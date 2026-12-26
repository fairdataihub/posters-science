import type { BulkStorageWarning } from "../types/bulkStorageSync";

/** Only explicitly marked development sites expose configuration guidance. */
export function bulkStorageWarning(
  code: BulkStorageWarning["code"],
  siteEnv?: string,
  upstreamStatus?: number,
): BulkStorageWarning {
  if (siteEnv === "development" || siteEnv === "dev") {
    const status =
      Number.isInteger(upstreamStatus) &&
      upstreamStatus! >= 100 &&
      upstreamStatus! <= 599
        ? ` (HTTP ${upstreamStatus})`
        : "";
    const titles = {
      auth: `Development: Bunny storage rejected access${status}`,
      unconfigured: "Development: Bunny storage configuration is missing",
      unavailable: `Development: Bunny storage check failed${status}`,
    };
    const guidance =
      code === "unconfigured"
        ? "Set NUXT_BUNNY_PRIVATE_STORAGE and NUXT_BUNNY_PRIVATE_STORAGE_KEY in this worktree's .env, then restart pnpm dev."
        : code === "auth"
          ? "Check NUXT_BUNNY_PRIVATE_STORAGE and NUXT_BUNNY_PRIVATE_STORAGE_KEY in this worktree's .env. Confirm the private zone's storage password and primary-region endpoint in Bunny's Access page, then restart pnpm dev."
          : "Check connectivity to Bunny and NUXT_BUNNY_PRIVATE_STORAGE in this worktree's .env. Check server logs for the failed storage request; restart pnpm dev if configuration changed.";

    return {
      code,
      title: titles[code],
      message: `${guidance} The saved file list is retained. Extraction is paused until storage verification succeeds.`,
      retryLabel: "Retry storage check",
      showContactSupport: false,
    };
  }

  const titles = {
    auth: "We couldn't access your uploaded files",
    unconfigured: "File uploads are temporarily unavailable",
    unavailable: "We couldn't refresh your uploaded files",
  };
  const message =
    code === "unconfigured"
      ? "You can still view your saved draft details. Uploading files and starting extraction are temporarily unavailable. Try again shortly, or contact us if this continues."
      : "Your saved draft details are still available. We couldn't verify the uploaded files, so extraction is paused. Try again shortly, or contact us if this continues.";

  return {
    code,
    title: titles[code],
    message,
    retryLabel: "Try again",
    showContactSupport: true,
  };
}
