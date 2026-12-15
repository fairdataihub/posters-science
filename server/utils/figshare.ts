import {
  createFigshareClient,
  figshareFetch,
  FigshareApiError,
  type FigshareAccount,
} from "./figshareClient";
import {
  decryptFigshareToken,
  encryptFigshareToken,
  isFigshareTokenEncryptionConfigured,
} from "./figshareTokenCrypto";
import type { FigshareSiteState } from "#shared/utils/maintenance";
import type { FigshareDraftReason } from "#shared/types/figsharePublishForm";
import { figshareApiBase } from "./figshareApiBase";
import { isUnderMaintenance } from "./maintenance";

/**
 * Figshare connections: OAuth sign-in and personal tokens, stored encrypted in
 * FigshareToken, one per user. Mirrors the Zenodo connection (zenodo.ts):
 *
 * - An OAuth token is refreshed shortly before it expires.
 * - A personal token is deleted an hour after it is connected, because it
 *   never expires on Figshare and grants full access to the account.
 * - A token Figshare rejects is deleted so the UI offers to connect again.
 * - Tokens never appear in logs, responses or errors.
 */

// A personal token is kept for an hour, the same limit as Zenodo's.
export const FIGSHARE_PERSONAL_TOKEN_LIFETIME_MS = 60 * 60 * 1000;

// Refresh an OAuth token this long before it expires, so a publish that takes
// a minute never runs into the expiry halfway through.
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

function figshareConfig() {
  const config = useRuntimeConfig();

  return {
    endpoint: (config.figshareEndpoint || "https://figshare.com").replace(
      /\/+$/,
      "",
    ),
    apiEndpoint: figshareApiBase(config.figshareApiEndpoint),
    clientId: config.figshareClientId,
    clientSecret: config.figshareClientSecret,
    redirectUri: config.figshareRedirectUri,
  };
}

/** Figshare can be used at all: an API address and a token encryption key. */
export function isFigshareConfigured() {
  return (
    !!figshareConfig().apiEndpoint && isFigshareTokenEncryptionConfigured()
  );
}

/** Any site but production: local, staging and preview deploys. */
export function isFigshareTestSite() {
  const config = useRuntimeConfig();

  return (config.siteEnv || config.public.siteEnv) !== "production";
}

/** Local development, where whoever publishes is the developer testing it. */
export function isFigshareLocalSite() {
  const config = useRuntimeConfig();
  const siteEnv = config.siteEnv || config.public.siteEnv;

  return siteEnv === "development" || siteEnv === "dev";
}

/** The host publish runs go to (NUXT_FIGSHARE_API_ENDPOINT). */
export function figshareApiHost() {
  try {
    return new URL(figshareConfig().apiEndpoint).hostname;
  } catch {
    return "";
  }
}

/**
 * Publish runs may reach figshare.com, where an item stays public until
 * Figshare support takes it down. Only Figshare's staging site, figsh.com,
 * counts as safe to test on. Any other address, or one that can't be read,
 * counts as production, so an unfamiliar host gets the warnings too.
 */
export function publishesToProductionFigshare() {
  const host = figshareApiHost();

  return !(host === "figsh.com" || host.endsWith(".figsh.com"));
}

/**
 * Publish runs stop at a private draft by default: on any test site whose runs
 * may reach figshare.com. An admin can still pick Live in the Maintenance tab,
 * see figshareDraftReason. A test site on figsh.com follows the production
 * rules instead, with Live as the default, since nothing there reaches
 * figshare.com.
 */
export function isFigshareDraftOnly() {
  return isFigshareTestSite() && publishesToProductionFigshare();
}

/**
 * Why a publish run stops at a private draft, or null when it publishes.
 * maintenance: an admin set Figshare to drafts only (the figsharePublish
 * switch), or turned it off after the run started. site: this is not
 * production, its runs may reach figshare.com (isFigshareDraftOnly), and no
 * admin picked Live for it. Outside
 * production the figsharePublish switch is ignored: Drafts only is already
 * the default there, and Live is its own switch.
 */
export async function figshareDraftReason(): Promise<FigshareDraftReason | null> {
  if (await isUnderMaintenance("figshare")) return "maintenance";

  if (isFigshareDraftOnly()) {
    return (await isFigshareTestSiteLive()) ? null : "site";
  }

  if (await isUnderMaintenance("figsharePublish")) return "maintenance";

  return null;
}

/**
 * What Figshare does on this site right now, worked out the same way a
 * publish run does. The publish page reads it to label Figshare and to say
 * why runs stop at a private draft.
 */
export async function figshareSiteState() {
  const off = await isUnderMaintenance("figshare");
  const draftReason = off ? null : await figshareDraftReason();

  return {
    mode: off ? "off" : draftReason ? "draftsOnly" : "live",
    draftReason,
    localSite: isFigshareLocalSite(),
  } satisfies FigshareSiteState;
}

/** The Sign in with Figshare button can be offered. */
export function isFigshareOAuthConfigured() {
  const { clientId, clientSecret, redirectUri } = figshareConfig();

  return (
    isFigshareConfigured() && !!clientId && !!clientSecret && !!redirectUri
  );
}

export function figshareWebEndpoint() {
  return figshareConfig().endpoint;
}

/** Where users create a personal token. */
export function figshareApplicationsUrl() {
  return `${figshareConfig().endpoint}/account/applications`;
}

/**
 * Sign in with Figshare returns to the poster named in its state, or to a
 * bulk upload when the state names `bulk-<jobId>`.
 */
export const FIGSHARE_BULK_STATE_PREFIX = "bulk-";
export const FIGSHARE_BULK_JOB_ID = /^[a-z0-9]{8,64}$/;

export function figshareAuthorizeUrl(state: string) {
  const { endpoint, clientId, redirectUri } = figshareConfig();
  const query = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    scope: "all",
    state,
    redirect_uri: redirectUri,
  });

  return `${endpoint}/account/applications/authorize?${query.toString()}`;
}

export function figshareClientFor(token: string) {
  return createFigshareClient({
    token,
    apiBase: figshareConfig().apiEndpoint,
  });
}

type OAuthTokenBody = {
  access_token?: string;
  token?: string;
  refresh_token?: string;
  expires_in?: number;
};

async function requestFigshareToken(params: Record<string, string>) {
  const { apiEndpoint, clientId, clientSecret } = figshareConfig();
  // Figshare's token endpoint takes form or JSON bodies and always answers
  // 200 or 400 (docs.figshare.com, "Token endpoint").
  const response = await figshareFetch(`${apiEndpoint}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      ...params,
    }).toString(),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    // The body names the OAuth error (invalid_grant and so on) and carries no
    // token, so a short slice is safe to log.
    const body = await response.text().catch(() => "");

    console.error(
      `[Figshare] Token request (${params.grant_type}) failed: ${response.status} ${body.replace(/\s+/g, " ").slice(0, 200)}`,
    );

    return null;
  }

  const body = (await response.json().catch(() => null)) as OAuthTokenBody;
  const accessToken = body?.access_token ?? body?.token;

  if (!accessToken) return null;

  return {
    accessToken,
    refreshToken: body.refresh_token ?? null,
    expiresIn: Number.isFinite(body.expires_in) ? body.expires_in! : null,
  };
}

async function storeOAuthToken(
  userId: string,
  token: {
    accessToken: string;
    refreshToken: string | null;
    expiresIn: number | null;
  },
) {
  const data = {
    tokenType: "oauth",
    accessToken: encryptFigshareToken(token.accessToken, userId, "accessToken"),
    refreshToken: token.refreshToken
      ? encryptFigshareToken(token.refreshToken, userId, "refreshToken")
      : null,
    expiresAt: token.expiresIn
      ? new Date(Date.now() + token.expiresIn * 1000)
      : null,
  };

  await prisma.figshareToken.upsert({
    where: { userId },
    update: data,
    create: { userId, ...data },
  });
}

/** Trades the code from the OAuth redirect for a token and stores it. */
export async function exchangeFigshareCode(userId: string, code: string) {
  // The authorize request sent redirect_uri, so the token request repeats it
  // (RFC 6749 4.1.3). Figshare's docs don't list it here, but servers that
  // check it need it, and ones that don't ignore it.
  const token = await requestFigshareToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: figshareConfig().redirectUri,
  });

  if (!token) return false;

  await storeOAuthToken(userId, token);
  console.log("[Figshare] OAuth token stored");

  return true;
}

async function deleteFigshareToken(userId: string) {
  await prisma.figshareToken.deleteMany({ where: { userId } });
}

export async function disconnectFigshare(userId: string) {
  await deleteFigshareToken(userId);
}

/**
 * The usable access token for the user, refreshing an OAuth token that is
 * about to expire. Null with a reason when there is none.
 */
export async function getFigshareAccessToken(userId: string): Promise<
  | { token: string; tokenType: string; expiresAt: Date | null }
  | {
      token: null;
      reason: "none" | "personal-expired" | "expired";
    }
> {
  const row = await prisma.figshareToken.findUnique({ where: { userId } });

  if (!row) return { token: null, reason: "none" };

  const now = Date.now();

  if (row.tokenType === "personal") {
    if (row.expiresAt && row.expiresAt.getTime() <= now) {
      await prisma.figshareToken.deleteMany({
        where: {
          userId,
          tokenType: "personal",
          expiresAt: { lte: new Date() },
        },
      });

      return { token: null, reason: "personal-expired" };
    }

    const token = decryptFigshareToken(row.accessToken, userId, "accessToken");

    if (!token) {
      console.error("[Figshare] Stored token could not be decrypted");
      await deleteFigshareToken(userId);

      return { token: null, reason: "none" };
    }

    return { token, tokenType: "personal", expiresAt: row.expiresAt };
  }

  const accessToken = decryptFigshareToken(
    row.accessToken,
    userId,
    "accessToken",
  );

  if (!accessToken) {
    console.error("[Figshare] Stored token could not be decrypted");
    await deleteFigshareToken(userId);

    return { token: null, reason: "none" };
  }

  const expiresAt = row.expiresAt?.getTime();
  const needsRefresh =
    expiresAt !== undefined && expiresAt - now < REFRESH_MARGIN_MS;

  if (!needsRefresh) {
    return { token: accessToken, tokenType: "oauth", expiresAt: row.expiresAt };
  }

  const refreshToken = row.refreshToken
    ? decryptFigshareToken(row.refreshToken, userId, "refreshToken")
    : null;
  const refreshed =
    refreshToken && isFigshareOAuthConfigured()
      ? await requestFigshareToken({
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        })
      : null;

  if (refreshed) {
    // Figshare may not rotate the refresh token; keep the old one then.
    await storeOAuthToken(userId, {
      ...refreshed,
      refreshToken: refreshed.refreshToken ?? refreshToken,
    });
    console.log("[Figshare] OAuth token refreshed");

    return {
      token: refreshed.accessToken,
      tokenType: "oauth",
      expiresAt: refreshed.expiresIn
        ? new Date(Date.now() + refreshed.expiresIn * 1000)
        : null,
    };
  }

  // Not refreshed but not expired yet: it still works until expiresAt.
  if (expiresAt !== undefined && expiresAt > now) {
    return { token: accessToken, tokenType: "oauth", expiresAt: row.expiresAt };
  }

  await deleteFigshareToken(userId);

  return { token: null, reason: "expired" };
}

export type FigshareConnectionStatus = {
  connected: boolean;
  tokenType?: string;
  expiresAt?: string | null;
  account?: {
    name: string;
    email?: string;
    orcid?: string;
    institutional: boolean;
  };
  message?: string;
  personalTokenExpired?: boolean;
};

function accountName(account: FigshareAccount) {
  return (
    [account.first_name, account.last_name].filter(Boolean).join(" ").trim() ||
    account.email ||
    `Figshare account ${account.id}`
  );
}

/**
 * Checks the stored connection against Figshare. A token Figshare rejects is
 * deleted. A Figshare outage keeps the token and says so.
 */
export async function getFigshareConnectionStatus(userId: string): Promise<
  FigshareConnectionStatus & {
    token?: string;
    rawAccount?: FigshareAccount;
  }
> {
  const stored = await getFigshareAccessToken(userId);

  if (stored.token === null) {
    if (stored.reason === "personal-expired") {
      return {
        connected: false,
        personalTokenExpired: true,
        message:
          "We deleted your personal token because it was connected over an hour ago. Create a new token on Figshare and connect again.",
      };
    }

    if (stored.reason === "expired") {
      return {
        connected: false,
        message:
          "Your Figshare connection has expired. Sign in to Figshare again to continue.",
      };
    }

    return { connected: false };
  }

  try {
    const account = await figshareClientFor(stored.token).account();

    return {
      connected: true,
      tokenType: stored.tokenType,
      expiresAt: stored.expiresAt?.toISOString() ?? null,
      account: {
        name: accountName(account),
        ...(account.email && { email: account.email }),
        ...(account.orcid_id && { orcid: account.orcid_id }),
        institutional: !!account.institution_id,
      },
      token: stored.token,
      rawAccount: account,
    };
  } catch (error) {
    if (error instanceof FigshareApiError && error.isTokenRejection) {
      console.log(
        `[Figshare] Token rejected (status: ${error.status}), deleting it`,
      );
      await deleteFigshareToken(userId);

      return {
        connected: false,
        message:
          stored.tokenType === "personal"
            ? "Figshare no longer accepts your personal token. It may have been deleted on Figshare. Create a new token and connect again."
            : "Figshare no longer accepts this connection. Sign in to Figshare again to continue.",
      };
    }

    console.warn(
      `[Figshare] Connection check failed, keeping the token: ${error instanceof Error ? error.message : error}`,
    );

    return {
      connected: false,
      message: "We couldn't reach Figshare. Please try again in a few minutes.",
    };
  }
}

export type FigsharePersonalTokenResult =
  | "connected"
  | "rejected"
  | "unavailable";

/**
 * Checks a personal token the user pasted in and stores it, encrypted, once
 * Figshare accepts it. Replaces any earlier connection.
 */
export async function connectFigsharePersonalToken(
  userId: string,
  token: string,
): Promise<FigsharePersonalTokenResult> {
  try {
    await createFigshareClient({
      token,
      apiBase: figshareConfig().apiEndpoint,
      retries: 0,
      timeoutMs: 15_000,
    }).account();
  } catch (error) {
    if (error instanceof FigshareApiError && error.isTokenRejection) {
      console.log(
        `[Figshare] Personal token rejected (status: ${error.status}), not stored`,
      );

      return "rejected";
    }

    console.warn(
      `[Figshare] Personal token check failed, not stored: ${error instanceof Error ? error.message : error}`,
    );

    return "unavailable";
  }

  const data = {
    tokenType: "personal",
    accessToken: encryptFigshareToken(token, userId, "accessToken"),
    refreshToken: null,
    expiresAt: new Date(Date.now() + FIGSHARE_PERSONAL_TOKEN_LIFETIME_MS),
  };

  await prisma.figshareToken.upsert({
    where: { userId },
    update: data,
    create: { userId, ...data },
  });

  console.log("[Figshare] Personal token accepted and stored");

  return "connected";
}

/** Deletes every personal token connected over an hour ago. */
export async function purgeExpiredFigsharePersonalTokens() {
  const { count } = await prisma.figshareToken.deleteMany({
    where: { tokenType: "personal", expiresAt: { lte: new Date() } },
  });

  if (count > 0) {
    console.log(`[Figshare] Deleted ${count} expired personal token(s)`);
  }

  return count;
}
