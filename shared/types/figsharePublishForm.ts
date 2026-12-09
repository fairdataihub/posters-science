/** Why a Figshare run stops at a private draft. */
export type FigshareDraftReason = "maintenance" | "site";

export type FigshareLicenseOption = {
  value: number;
  name: string;
  url?: string;
  /** Bulk form only: the license's SPDX id in the bulk license list, or null. */
  spdxId?: string | null;
};

export type FigshareCategoryOption = {
  id: number;
  title: string;
  parentId: number | null;
  path: string | null;
  selectable: boolean;
};

/**
 * What every Figshare publish form gets from the server: how the user can
 * connect on this site, whether they are connected, and the licenses and
 * categories their account offers (server/utils/figsharePublishForm.ts).
 */
export type FigshareFormStatus = {
  configured: boolean;
  paused: boolean;
  oauthAvailable: boolean;
  tokenSignIn: boolean;
  /**
   * Publishing stops at a private draft: outside production (site), or while
   * an admin has set Figshare to drafts only (maintenance).
   */
  draftOnly?: boolean;
  draftReason?: FigshareDraftReason | null;
  /** Local development that really publishes to figshare.com. */
  localPublishesToFigshare?: boolean;
  applicationsUrl: string;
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
  optionsError?: string;
  licenses?: FigshareLicenseOption[];
  categories?: FigshareCategoryOption[];
  suggestedLicenseId?: number | null;
};

/** GET /api/release/figshare: the form for one poster. */
export type FigsharePosterFormStatus = FigshareFormStatus & {
  familyRepository: "zenodo" | "figshare" | null;
  isVersion: boolean;
  linked: { articleId: number; status: string; url: string | null } | null;
  suggestedCategoryIds?: number[];
  missing?: string[];
};

/** One poster of a bulk upload, as the bulk Figshare form sees it. */
export type FigshareBulkPosterState = {
  posterId: number;
  published: boolean;
  publishedOnZenodo: boolean;
  figshare: {
    articleId: number;
    status: string;
    url: string | null;
    doi: string | null;
    /**
     * The item's private page while it is a draft and the site only makes
     * private drafts, so the row can link to it after a reload. Null otherwise.
     */
    privateUrl: string | null;
  } | null;
  /** What the poster's metadata still lacks for Figshare. */
  missing: string[];
};

/** GET /api/bulk-poster-submissions/:jobId/figshare */
export type FigshareBulkFormStatus = FigshareFormStatus & {
  /** The SPDX license the whole batch uses, from the license step. */
  batchLicense: string | null;
  /**
   * A poster in the batch is published (or waiting for a Figshare review), so
   * the batch license can't change any more.
   */
  licenseLocked: boolean;
  posters: FigshareBulkPosterState[];
};

/** The parts of a bulk publish step row the Figshare section reads. */
export type FigshareBulkRow = {
  itemId: string;
  posterId: number;
  title: string;
  status: "ready" | "publishing" | "published" | "failed" | "skipped";
  /** The private draft a draft-only run left, if any. */
  figshareDraftUrl?: string;
};

/** What the bulk Figshare section changes on a row while publishing. */
export type FigshareBulkRowPatch = {
  status?: FigshareBulkRow["status"];
  error?: string;
  repository?: "figshare";
  recordUrl?: string;
  doi?: string;
  figshareDraftUrl?: string;
  /** A private draft item exists on Figshare for the poster. */
  figshareDraft?: boolean;
  figshareUnderReview?: boolean;
};
