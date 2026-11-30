// Runtime maintenance switches. These live in
// the database so an admin can pause a workflow from /admin without a redeploy.

export const MAINTENANCE_KEYS = [
  "extraction",
  "zenodoOAuth",
  "zenodoToken",
  "versioning",
  "orcidSignIn",
  "figshare",
  "figsharePublish",
] as const;

export type MaintenanceKey = (typeof MAINTENANCE_KEYS)[number];

export const MAINTENANCE_LABELS: Record<MaintenanceKey, string> = {
  extraction: "Poster uploads and metadata extraction",
  zenodoOAuth: "Zenodo OAuth sign-in",
  zenodoToken: "Zenodo personal access token sign-in",
  versioning: "New poster versions",
  orcidSignIn: "ORCID sign-in",
  figshare: "Figshare publication",
  figsharePublish: "Publishing on Figshare",
};

export const MAINTENANCE_DESCRIPTIONS: Record<MaintenanceKey, string> = {
  extraction:
    "Anything that needs the extraction service: new uploads, thumbnail generation, extraction retries, and version drafts that re-extract metadata.",
  zenodoOAuth: "The Sign in to Zenodo button.",
  zenodoToken: "Connecting Zenodo by pasting a personal access token.",
  versioning:
    "Starting a new version of a published poster, whether it copies or re-extracts metadata. Drafts already in progress stay editable.",
  orcidSignIn:
    "Signing in, signing up and linking accounts with ORCID. Email and password sign-in keep working, and people can still unlink ORCID.",
  figshare:
    "Connecting Figshare and publishing to it, including for users who are already connected. Zenodo and downloads keep working.",
  figsharePublish:
    "Making Figshare items public. Publish runs stop at a private draft on the user's Figshare account, and the poster stays unpublished here.",
};

/**
 * What each switch blocks that another switch also blocks. Shown in the admin
 * panel so overlaps like extraction and versioning are not a surprise.
 */
export const MAINTENANCE_OVERLAPS: Partial<Record<MaintenanceKey, string>> = {
  extraction:
    "Also stops version drafts that re-extract metadata. Copying metadata into a new version still works unless new poster versions is paused too.",
  versioning:
    "Covers both metadata modes, so it stops re-extract drafts whether or not uploads and extraction is paused.",
};

export const MAINTENANCE_FALLBACK_MESSAGES: Record<MaintenanceKey, string> = {
  extraction:
    "Poster uploads are paused for maintenance. Please try again shortly.",
  // Shown above the personal access token form, which explains what to do next.
  zenodoOAuth: "Signing in with your Zenodo account is paused for maintenance.",
  zenodoToken:
    "Connecting Zenodo with a personal access token is paused for maintenance. Please try again shortly.",
  versioning:
    "Editing published posters is paused for maintenance. Please try again shortly.",
  // Accounts made with ORCID have no password, so point them at the way back in.
  orcidSignIn:
    "Signing in with ORCID is paused for maintenance. Use your email and password instead. If your account was made with ORCID, use Forgot your password to set one.",
  figshare:
    "Publishing to Figshare is paused for maintenance. Please try again shortly.",
  figsharePublish:
    "Publishing to Figshare is paused for maintenance. You can still save your poster as a private draft on your Figshare account, and publish it from here once publishing is back.",
};

export function isMaintenanceKey(value: unknown): value is MaintenanceKey {
  return (
    typeof value === "string" &&
    (MAINTENANCE_KEYS as readonly string[]).includes(value)
  );
}

/** Falls back to a sensible default when an admin leaves the message blank. */
export function resolveMaintenanceMessage(
  key: MaintenanceKey,
  message?: string | null,
): string {
  const trimmed = message?.trim();

  return trimmed ? trimmed : MAINTENANCE_FALLBACK_MESSAGES[key];
}

export type ActiveMaintenance = {
  key: MaintenanceKey;
  message: string;
  // True when the admin left the message blank and `message` is the default.
  usesDefaultMessage: boolean;
  since: string | null;
};

/*
 * Zenodo publishing has no switch of its own. Users connect their Zenodo
 * account with OAuth sign-in or a personal access token, each with a switch,
 * and pausing both turns Zenodo off: nobody can connect or publish, including
 * users who are already connected. The admin panel edits the pair as one card
 * with these four modes, and users see at most one notice for them.
 */
export const ZENODO_SIGN_IN_KEYS = [
  "zenodoOAuth",
  "zenodoToken",
] as const satisfies readonly MaintenanceKey[];

export type ZenodoSignInKey = (typeof ZENODO_SIGN_IN_KEYS)[number];

export function isZenodoSignInKey(value: string): value is ZenodoSignInKey {
  return (ZENODO_SIGN_IN_KEYS as readonly string[]).includes(value);
}

export const ZENODO_MODES = [
  "live",
  "oauthPaused",
  "tokenPaused",
  "off",
] as const;

export type ZenodoMode = (typeof ZENODO_MODES)[number];

export function zenodoModeFor(
  paused: Record<ZenodoSignInKey, boolean>,
): ZenodoMode {
  if (paused.zenodoOAuth && paused.zenodoToken) return "off";
  if (paused.zenodoOAuth) return "oauthPaused";
  if (paused.zenodoToken) return "tokenPaused";

  return "live";
}

export function zenodoSwitchesFor(
  mode: ZenodoMode,
): Record<ZenodoSignInKey, boolean> {
  return {
    zenodoOAuth: mode === "oauthPaused" || mode === "off",
    zenodoToken: mode === "tokenPaused" || mode === "off",
  };
}

export const ZENODO_MODE_LABELS: Record<ZenodoMode, string> = {
  live: "Live",
  oauthPaused: "OAuth paused",
  tokenPaused: "Tokens paused",
  off: "Off",
};

export const ZENODO_MODE_DESCRIPTIONS: Record<ZenodoMode, string> = {
  live: "Users connect with the Sign in to Zenodo button or a personal access token.",
  oauthPaused:
    "Users connect with a personal access token only. Use this when Zenodo's OAuth is failing.",
  tokenPaused: "Users connect with the Sign in to Zenodo button only.",
  off: "Nobody can connect or publish to Zenodo, including users who are already connected.",
};

/** Title of the one notice users see while Zenodo is off. */
export const ZENODO_OFF_LABEL = "Zenodo publication";

export const ZENODO_OFF_FALLBACK_MESSAGE =
  "Publishing to Zenodo is paused for maintenance. Please try again shortly.";

export type ZenodoMaintenance = {
  mode: ZenodoMode;
  /** The notice to show while Zenodo is off, null in every other mode. */
  off: { message: string; since: string | null } | null;
};

export function resolveZenodoMaintenance(
  active: readonly ActiveMaintenance[],
): ZenodoMaintenance {
  const oauth = active.find((entry) => entry.key === "zenodoOAuth");
  const token = active.find((entry) => entry.key === "zenodoToken");
  const mode = zenodoModeFor({ zenodoOAuth: !!oauth, zenodoToken: !!token });

  if (!oauth || !token) return { mode, off: null };

  // The admin panel saves one message on both rows. Each row's default speaks
  // for a single way of connecting, so a blank message gets the off default.
  const custom = [oauth, token].find((entry) => !entry.usesDefaultMessage);
  // Zenodo went off when the second switch was paused.
  const since =
    [oauth.since, token.since]
      .filter((value) => value !== null)
      .sort()
      .at(-1) ?? null;

  return {
    mode,
    off: { message: custom?.message ?? ZENODO_OFF_FALLBACK_MESSAGE, since },
  };
}

/*
 * Figshare has three modes, edited as one card in the admin panel. The
 * figshare switch turns it off: nobody can connect or publish. The
 * figsharePublish switch keeps it in drafts only: users connect and run the
 * form as usual, but the run stops at a private draft on their Figshare
 * account. Off wins when both are on.
 *
 * On a test site whose runs may reach figshare.com (isFigshareDraftOnly on the
 * server) Drafts only is the default instead, since only Figshare support can
 * take down a published item there. A test site on Figshare's staging site,
 * figsh.com, follows the production rules. There the figsharePublish switch has no effect
 * and Live is its own switch, which an admin turns on after a warning. The
 * helpers below take siteDraftOnly for that.
 */
export const FIGSHARE_KEYS = [
  "figshare",
  "figsharePublish",
] as const satisfies readonly MaintenanceKey[];

export type FigshareKey = (typeof FIGSHARE_KEYS)[number];

export function isFigshareKey(value: string): value is FigshareKey {
  return (FIGSHARE_KEYS as readonly string[]).includes(value);
}

/**
 * Not a pause: Live on a site that isn't production. Stored with the
 * maintenance switches for the same who and when history, but kept out of
 * MAINTENANCE_KEYS so it never shows up as maintenance.
 */
export const FIGSHARE_TEST_SITE_LIVE_KEY = "figshareTestSiteLive";

/** Every switch the Figshare item in the admin panel reads and saves. */
export const FIGSHARE_SWITCH_KEYS = [
  ...FIGSHARE_KEYS,
  FIGSHARE_TEST_SITE_LIVE_KEY,
] as const;

export type FigshareSwitchKey = (typeof FIGSHARE_SWITCH_KEYS)[number];

export function isFigshareSwitchKey(value: string): value is FigshareSwitchKey {
  return (FIGSHARE_SWITCH_KEYS as readonly string[]).includes(value);
}

/** Every row the admin panel reads and saves. */
export const ADMIN_SWITCH_KEYS = [
  ...MAINTENANCE_KEYS,
  FIGSHARE_TEST_SITE_LIVE_KEY,
] as const;

export const FIGSHARE_MODES = ["live", "draftsOnly", "off"] as const;

export type FigshareMode = (typeof FIGSHARE_MODES)[number];

export function figshareModeFor(
  switches: Record<FigshareKey, boolean> &
    Partial<Record<typeof FIGSHARE_TEST_SITE_LIVE_KEY, boolean>>,
  siteDraftOnly = false,
): FigshareMode {
  if (switches.figshare) return "off";

  if (siteDraftOnly) {
    return switches.figshareTestSiteLive ? "live" : "draftsOnly";
  }

  return switches.figsharePublish ? "draftsOnly" : "live";
}

export function figshareSwitchesFor(
  mode: FigshareMode,
  siteDraftOnly = false,
): Record<FigshareSwitchKey, boolean> {
  return {
    figshare: mode === "off",
    // Outside production Drafts only is the site's own default, not a switch.
    figsharePublish: mode === "draftsOnly" && !siteDraftOnly,
    // Off and Drafts only clear it, so coming back from Off never lands on
    // Live by surprise.
    figshareTestSiteLive: mode === "live" && siteDraftOnly,
  };
}

/** The switch that holds the message users see in a mode, if any. */
export function figshareKeyFor(
  mode: FigshareMode,
  siteDraftOnly = false,
): FigshareKey | null {
  if (mode === "off") return "figshare";
  if (mode === "draftsOnly" && !siteDraftOnly) return "figsharePublish";

  return null;
}

export const FIGSHARE_MODE_LABELS: Record<FigshareMode, string> = {
  live: "Live",
  draftsOnly: "Drafts only",
  off: "Off",
};

export const FIGSHARE_MODE_DESCRIPTIONS: Record<FigshareMode, string> = {
  live: "Users connect and publish to Figshare.",
  draftsOnly:
    "Users connect and fill in the form, but the run stops at a private draft on their Figshare account. Nothing becomes public.",
  off: "Nobody can connect or publish to Figshare, including users who are already connected.",
};

/**
 * On the Figshare publish form during local development, while publishing is
 * on and goes to figshare.com. Staging users never see it.
 */
export const FIGSHARE_LOCAL_LIVE_NOTICE = {
  title: "Local site: this publishes to figshare.com for real",
  description:
    "Publishing is turned on here and points at figshare.com, so the button makes a public item with a DOI. You can't delete it afterwards, only Figshare support can take it down. Test on Figshare's staging site, figsh.com, instead.",
};

/**
 * What Figshare does on this site, as /api/maintenance reports it. Worked out
 * on the server because it depends on the site as well as the switches.
 */
export type FigshareSiteState = {
  mode: FigshareMode;
  /** Why runs stop at a private draft, null while they publish. */
  draftReason: "maintenance" | "site" | null;
  /** Local development. */
  localSite: boolean;
};

/** The switches alone, as production reads them. Only a fallback. */
export function resolveFigshareMode(
  active: readonly ActiveMaintenance[],
): FigshareMode {
  return figshareModeFor({
    figshare: active.some((entry) => entry.key === "figshare"),
    figsharePublish: active.some((entry) => entry.key === "figsharePublish"),
  });
}
