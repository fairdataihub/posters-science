// Figshare asks for categories from the ANZSRC Fields of Research list,
// while extraction gives each poster one of the four OpenAlex domains. Each
// domain is paired with the closest catch-all Figshare category, which the
// forms fill in so the user only has to change it if they want something
// more precise.
import type { FigshareCategory } from "~~/server/utils/figshareClient";

// OpenAlex domain -> ANZSRC 2020 code of the closest "not elsewhere
// classified" category. Health Sciences in OpenAlex is mostly medicine,
// which ANZSRC files under biomedical and clinical sciences (32), not
// health sciences (42, public health and nursing).
const DOMAIN_SOURCE_IDS: Record<string, string> = {
  "life sciences": "319999",
  "health sciences": "329999",
  "physical sciences": "519999",
  "social sciences": "449999",
};

function domainKey(domain: string | null | undefined) {
  const key = domain?.trim().toLowerCase() ?? "";

  return Object.hasOwn(DOMAIN_SOURCE_IDS, key) ? key : null;
}

/**
 * The domain most of the posters have. A tie goes to the domain seen first.
 * Posters without one of the four domains are not counted.
 */
export function majorityDomain(domains: (string | null | undefined)[]) {
  const counts = new Map<string, number>();

  for (const domain of domains) {
    const key = domainKey(domain);

    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  let best: string | null = null;

  for (const [key, count] of counts) {
    if (best === null || count > counts.get(best)!) best = key;
  }

  return best;
}

/**
 * The Figshare category ids to start the form with for this domain: the
 * account's category with the domain's ANZSRC code, if it offers one.
 * Institutional portals with their own category list get no suggestion.
 */
export function figshareCategoryIdsForDomain(
  domain: string | null | undefined,
  categories: Pick<FigshareCategory, "id" | "source_id" | "is_selectable">[],
) {
  const key = domainKey(domain);

  if (!key) return [];

  const match = categories.find(
    (category) =>
      category.source_id === DOMAIN_SOURCE_IDS[key] &&
      category.is_selectable !== false,
  );

  return match ? [match.id] : [];
}
