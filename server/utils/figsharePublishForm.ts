// What the Figshare publish forms (one poster, or a bulk upload) share: how
// the user can connect on this site, the licenses and categories their
// account offers, and what a poster's metadata still lacks for Figshare.
import type { PosterMetadata } from "#shared/generated/client";
import type { FigsharePosterFixes } from "#shared/types/figsharePublishForm";
import { figshareExtras } from "#shared/utils/figshareLimits";
import type {
  FigshareCategory,
  FigshareLicense,
} from "~~/server/utils/figshareClient";

// figshare.com accounts all see the same licenses and categories, and an
// institution's accounts share theirs, so both are cached per institution.
const OPTIONS_TTL_MS = 60 * 60 * 1000;
const optionsCache = new Map<
  number,
  {
    at: number;
    licenses: FigshareLicense[];
    categories: FigshareCategory[];
  }
>();

export async function figshareAccountOptions(
  token: string,
  institutionId: number,
) {
  const cached = optionsCache.get(institutionId);

  if (cached && Date.now() - cached.at < OPTIONS_TTL_MS) return cached;

  const client = figshareClientFor(token);
  const licenses = await client.licenses();
  const categories = await client.categories();
  const entry = { at: Date.now(), licenses, categories };

  optionsCache.set(institutionId, entry);

  return entry;
}

export const FIGSHARE_OPTIONS_ERROR =
  "We couldn't load your Figshare licenses and categories. Please try again in a few minutes.";

/** How the user can connect, and whether a run stops at a private draft. */
export async function figshareSiteStatus() {
  const paused = await isUnderMaintenance("figshare");
  const draftReason = await figshareDraftReason();
  const configured = isFigshareConfigured();

  return {
    configured,
    paused,
    oauthAvailable: configured && !paused && isFigshareOAuthConfigured(),
    tokenSignIn: configured && !paused,
    // Publishing stops at a private draft outside production, and while an
    // admin has set Figshare to drafts only.
    draftOnly: draftReason !== null,
    draftReason,
    // Local development that really publishes to figshare.com, so the form
    // warns the developer. Staging shows nothing here; its admins are warned
    // in the Maintenance tab instead.
    localPublishesToFigshare:
      draftReason === null &&
      isFigshareLocalSite() &&
      publishesToProductionFigshare(),
    applicationsUrl: figshareApplicationsUrl(),
  };
}

/** The account's licenses and categories, as the forms list them. */
export function figshareFormChoices(
  licenses: FigshareLicense[],
  categories: FigshareCategory[],
) {
  return {
    licenses: licenses.map(({ value, name, url }) => ({ value, name, url })),
    categories: categories.map((category) => ({
      id: category.id,
      title: category.title,
      parentId: category.parent_id ?? null,
      path: category.path ?? null,
      selectable: category.is_selectable !== false,
    })),
  };
}

/**
 * What the poster's metadata lacks, or has too much of, for Figshare. The
 * license and categories are chosen in the form, so they are filled in here.
 */
export function figsharePosterFixes(poster: {
  title: string;
  description: string;
  posterMetadata: PosterMetadata | null;
}): FigsharePosterFixes {
  if (!poster.posterMetadata) {
    return {
      missing: ["The poster's metadata"],
      overLimit: [],
      extras: [],
    };
  }

  const { missing, overLimit } = buildFigshareArticle(
    poster,
    poster.posterMetadata,
    { categoryIds: [0], licenseId: 1 },
  );

  return {
    missing,
    overLimit,
    extras: figshareExtras(figshareLists(poster.posterMetadata)),
  };
}

/** The metadata lists Figshare limits, as stored. */
export function figshareLists(meta: PosterMetadata) {
  const list = (value: unknown) => (Array.isArray(value) ? value : []);

  return {
    creators: list(meta.creators),
    subjects: meta.subjects,
    fundingReferences: list(meta.fundingReferences),
  };
}
