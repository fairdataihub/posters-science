// Figshare API v3 refuses items with longer lists than these.
export const FIGSHARE_AUTHORS_MAX = 100;
export const FIGSHARE_AFFILIATIONS_MAX = 10;
export const FIGSHARE_KEYWORDS_MAX = 100;
export const FIGSHARE_FUNDING_MAX = 100;
export const FIGSHARE_TITLE_MAX = 1000;
export const FIGSHARE_DESCRIPTION_MAX = 20_000;

type LimitCreator = {
  name?: string | null;
  givenName?: string | null;
  familyName?: string | null;
  nameType?: string | null;
  affiliation?: (string | { name?: string | null } | null)[] | null;
};

type LimitFunding = {
  funderName?: string | null;
  awardNumber?: string | null;
  awardTitle?: string | null;
};

export type FigshareLimitLists = {
  creators?: LimitCreator[] | null;
  subjects?: (string | null | undefined)[] | null;
  fundingReferences?: LimitFunding[] | null;
  title?: string | null;
  description?: string | null;
};

export const FIGSHARE_LIST_FIELDS = [
  "authors",
  "affiliations",
  "keywords",
  "funding",
] as const;
export type FigshareListField = (typeof FIGSHARE_LIST_FIELDS)[number];

// Too long to send, but only the author can shorten them.
export const FIGSHARE_TEXT_FIELDS = ["title", "description"] as const;
export type FigshareTextField = (typeof FIGSHARE_TEXT_FIELDS)[number];
export type FigshareLimitField = FigshareTextField | FigshareListField;

/** Entries past a limit, by name. `author` is set for affiliations. */
export type FigshareExtras = {
  field: FigshareLimitField;
  author?: string;
  items: string[];
};

const clean = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";

function authorName(creator: LimitCreator) {
  return (
    [clean(creator.givenName), clean(creator.familyName)]
      .filter(Boolean)
      .join(" ") || clean(creator.name)
  );
}

/** Authors with more affiliations than Figshare accepts. */
function crowdedAuthors(creators: LimitCreator[] | null | undefined) {
  return (creators ?? []).flatMap((creator) => {
    const name = authorName(creator);
    const isOrganization =
      clean(creator.nameType).toLowerCase() === "organizational";
    const names = (creator.affiliation ?? []).map((entry) =>
      clean(typeof entry === "string" ? entry : entry?.name),
    );
    const count = names.filter(Boolean).length;
    const extra = names.slice(FIGSHARE_AFFILIATIONS_MAX).filter(Boolean);

    return name && !isOrganization && count > FIGSHARE_AFFILIATIONS_MAX
      ? [{ name, count, extra }]
      : [];
  });
}

function fundingName(entry: LimitFunding) {
  return [entry.funderName, entry.awardNumber, entry.awardTitle]
    .map(clean)
    .filter(Boolean)
    .join(", ");
}

/** Keeps the first `max` named entries. Blanks don't count towards it. */
function splitAtLimit<T>(
  items: T[] | null | undefined,
  max: number,
  nameOf: (item: T) => string,
  repeatsCountOnce = false,
) {
  const kept: T[] = [];
  const extra: T[] = [];
  const seen = new Set<string>();
  let count = 0;

  for (const item of items ?? []) {
    const name = nameOf(item).toLowerCase();

    if (!name || (repeatsCountOnce && seen.has(name))) {
      kept.push(item);
    } else if (count < max) {
      count += 1;
      seen.add(name);
      kept.push(item);
    } else {
      extra.push(item);
    }
  }

  return { kept, extra };
}

const splitAuthors = <T extends LimitCreator>(creators?: T[] | null) =>
  splitAtLimit(creators, FIGSHARE_AUTHORS_MAX, authorName);
const splitKeywords = <T>(subjects?: T[] | null) =>
  splitAtLimit(subjects, FIGSHARE_KEYWORDS_MAX, clean, true);
const splitFunding = <T extends LimitFunding>(funding?: T[] | null) =>
  splitAtLimit(funding, FIGSHARE_FUNDING_MAX, fundingName);

const TEXT_MAX: Record<FigshareTextField, number> = {
  title: FIGSHARE_TITLE_MAX,
  description: FIGSHARE_DESCRIPTION_MAX,
};

/** Title and description lengths past Figshare's limits. */
function longTexts(lists: FigshareLimitLists) {
  return FIGSHARE_TEXT_FIELDS.flatMap((field) => {
    const length = clean(lists[field]).length;

    return length > TEXT_MAX[field]
      ? [{ field, length, max: TEXT_MAX[field] }]
      : [];
  });
}

const withCommas = (n: number) => n.toLocaleString("en-US");

/** What trimFigshareLists would delete, and text only the author can shorten. */
export function figshareExtras(lists: FigshareLimitLists): FigshareExtras[] {
  const extras: FigshareExtras[] = [
    ...longTexts(lists).map(({ field, length }) => ({
      field,
      items: [`${withCommas(length)} characters`],
    })),
    {
      field: "authors",
      items: splitAuthors(lists.creators).extra.map(authorName),
    },
    ...crowdedAuthors(lists.creators).map(({ name, extra }) => ({
      field: "affiliations" as const,
      author: name,
      items: extra,
    })),
    {
      field: "keywords",
      items: splitKeywords(lists.subjects).extra.map(clean),
    },
    {
      field: "funding",
      items: splitFunding(lists.fundingReferences).extra.map(fundingName),
    },
  ];

  return extras.filter(({ items }) => items.length > 0);
}

/** A copy with the entries past Figshare's limits removed from `fields`. */
export function trimFigshareLists<T extends FigshareLimitLists>(
  lists: T,
  fields: readonly FigshareListField[],
): T {
  const trimmed = { ...lists };

  if (fields.includes("authors")) {
    trimmed.creators = splitAuthors(lists.creators).kept;
  }
  if (fields.includes("affiliations")) {
    trimmed.creators = (trimmed.creators ?? []).map((creator) =>
      crowdedAuthors([creator]).length > 0
        ? {
            ...creator,
            affiliation: creator.affiliation?.slice(
              0,
              FIGSHARE_AFFILIATIONS_MAX,
            ),
          }
        : creator,
    );
  }
  if (fields.includes("keywords")) {
    trimmed.subjects = splitKeywords(lists.subjects).kept;
  }
  if (fields.includes("funding")) {
    trimmed.fundingReferences = splitFunding(lists.fundingReferences).kept;
  }

  return trimmed;
}

/** What a poster has too much of for Figshare, in words for the forms. */
export function figshareOverLimits(lists: FigshareLimitLists): string[] {
  const crowded = crowdedAuthors(lists.creators);
  const authors = (lists.creators ?? []).filter(authorName).length;
  const keywords = new Set(
    (lists.subjects ?? []).map((subject) => clean(subject).toLowerCase()),
  );
  const funding = (lists.fundingReferences ?? []).filter(fundingName).length;
  const over: string[] = [];

  keywords.delete("");

  for (const { field, length, max } of longTexts(lists)) {
    const name = field === "title" ? "Title" : "Description";

    over.push(
      `${name} of ${withCommas(length)} characters (Figshare's limit is ${withCommas(max)})`,
    );
  }
  if (authors > FIGSHARE_AUTHORS_MAX) {
    over.push(
      `${authors} authors (Figshare's limit is ${FIGSHARE_AUTHORS_MAX})`,
    );
  }
  if (crowded.length > 0) {
    const names = crowded
      .slice(0, 5)
      .map(({ name, count }) => `${name} (${count})`);

    if (crowded.length > 5) names.push(`${crowded.length - 5} more`);

    over.push(
      `Authors with over ${FIGSHARE_AFFILIATIONS_MAX} affiliations (Figshare's limit): ${names.join("; ")}`,
    );
  }
  if (keywords.size > FIGSHARE_KEYWORDS_MAX) {
    over.push(
      `${keywords.size} keywords (Figshare's limit is ${FIGSHARE_KEYWORDS_MAX})`,
    );
  }
  if (funding > FIGSHARE_FUNDING_MAX) {
    over.push(
      `${funding} funding entries (Figshare's limit is ${FIGSHARE_FUNDING_MAX})`,
    );
  }

  return over;
}
