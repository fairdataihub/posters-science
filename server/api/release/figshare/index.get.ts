// What the Figshare publish form needs: how the user can connect, whether
// they are connected, and the licenses and categories their account offers.
import { z } from "zod";
import type {
  FigshareCategory,
  FigshareLicense,
} from "~~/server/utils/figshareClient";
import { figshareCategoryIdsForDomain } from "~~/server/utils/figshareDomainCategory";

const querySchema = z.object({
  posterId: z.string().regex(/^\d+$/),
});

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const userId = session.user.id;
  const parsed = querySchema.safeParse(getQuery(event));

  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Missing poster" });
  }

  const posterId = Number(parsed.data.posterId);
  const poster = await prisma.poster.findFirst({
    where: { id: posterId, userId },
    include: {
      posterMetadata: true,
      figshareDeposition: true,
      zenodoDepositions: { select: { status: true } },
    },
  });

  if (!poster) {
    throw createError({ statusCode: 404, statusMessage: "Poster not found" });
  }

  // Versions stay in the repository their family is in.
  let familyRepository: "zenodo" | "figshare" | null = null;
  let familyArticleId: number | undefined;

  if (poster.versionRootId) {
    const latest = await prisma.poster.findFirst({
      where: {
        status: "published",
        versionSequence: { lt: poster.versionSequence },
        ...posterFamilyWhere(poster.versionRootId),
      },
      orderBy: { versionSequence: "desc" },
      select: {
        figshareDeposition: { select: { articleId: true } },
        zenodoDepositions: { select: { depositionId: true } },
      },
    });

    if (latest?.figshareDeposition) {
      familyRepository = "figshare";
      familyArticleId = latest.figshareDeposition.articleId;
    } else if (latest?.zenodoDepositions) {
      familyRepository = "zenodo";
    }
  }

  const site = await figshareSiteStatus();
  const base = {
    ...site,
    familyRepository,
    isVersion: !!poster.versionRootId,
    linked: poster.figshareDeposition
      ? {
          articleId: poster.figshareDeposition.articleId,
          status: poster.figshareDeposition.status,
          url: poster.figshareDeposition.publicUrl,
        }
      : null,
  };

  if (!site.configured || site.paused) {
    return { ...base, connected: false };
  }

  const status = await getFigshareConnectionStatus(userId);
  const { token, rawAccount, ...connection } = status;

  if (!status.connected || !token || !rawAccount) {
    return { ...base, ...connection };
  }

  let licenses: FigshareLicense[] = [];
  let categories: FigshareCategory[] = [];

  try {
    ({ licenses, categories } = await figshareAccountOptions(
      token,
      rawAccount.institution_id ?? 0,
    ));
  } catch (error) {
    console.warn(
      `[Figshare] Could not load licenses or categories: ${error instanceof Error ? error.message : error}`,
    );

    return {
      ...base,
      ...connection,
      optionsError: FIGSHARE_OPTIONS_ERROR,
    };
  }

  // A new version starts from the categories the item already has.
  let suggestedCategoryIds: number[] = [];

  if (familyArticleId || poster.figshareDeposition) {
    try {
      const article = await figshareClientFor(token).getArticle(
        poster.figshareDeposition?.articleId ?? familyArticleId!,
      );

      suggestedCategoryIds = figshareItemCategoryIds(article);
    } catch {
      // Only a suggestion.
    }
  }

  // A new item starts from the category closest to the poster's domain. An
  // item already on Figshare never does: if its categories couldn't be read,
  // the user picks them rather than having them replaced by a guess.
  const onFigshare = !!poster.figshareDeposition || !!familyArticleId;

  if (!onFigshare && suggestedCategoryIds.length === 0) {
    suggestedCategoryIds = figshareCategoryIdsForDomain(
      poster.posterMetadata?.domain,
      categories,
    );
  }

  const suggestedLicense = matchFigshareLicense(
    poster.posterMetadata?.license,
    licenses,
  );

  return {
    ...base,
    ...connection,
    ...figshareFormChoices(licenses, categories),
    suggestedLicenseId: suggestedLicense?.value ?? null,
    suggestedCategoryIds,
    missing: figshareMissingDetails(poster),
  };
});
