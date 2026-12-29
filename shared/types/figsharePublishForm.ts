import type {
  FigshareExtras,
  FigshareLimitIssue,
} from "#shared/utils/figshareLimits";

/** Why a Figshare run stops at a private draft. */
export type FigshareDraftReason = "maintenance" | "site";

export type FigshareLicenseOption = {
  value: number;
  name: string;
  url?: string;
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

/** What to change in a poster's metadata before Figshare accepts it. */
export type FigsharePosterFixes = {
  /** What the metadata still lacks. */
  missing: string[];
  /** Text and lists longer than Figshare accepts. */
  overLimit: FigshareLimitIssue[];
  /** The list entries past the limits, which we can remove for the user. */
  extras: FigshareExtras[];
};

/** GET /api/release/figshare: the form for one poster. */
export type FigsharePosterFormStatus = FigshareFormStatus & {
  familyRepository: "zenodo" | "figshare" | null;
  isVersion: boolean;
  linked: { articleId: number; status: string; url: string | null } | null;
  suggestedCategoryIds?: number[];
} & Partial<FigsharePosterFixes>;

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
} & FigsharePosterFixes;

/** GET /api/bulk-poster-submissions/:jobId/figshare */
export type FigshareBulkFormStatus = FigshareFormStatus & {
  /** The SPDX license the whole batch uses, from the license step. */
  batchLicense: string | null;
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
  figshareUnderReview?: boolean;
};
