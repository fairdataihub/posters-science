import { z } from "zod";

const querySchema = z.object({
  givenName: z.string().min(1, "Given name is required"),
  familyName: z.string().min(1, "Family name is required"),
  affiliation: z.string().optional(),
});

interface OrcidExpandedResult {
  "orcid-id": string;
  "given-names": string | null;
  "family-names": string | null;
  "institution-name": string[];
}

interface OrcidExpandedResponse {
  "expanded-result": OrcidExpandedResult[] | null;
  "num-found": number;
}

function quoteIfSpaced(value: string): string {
  return value.includes(" ") ? `"${value}"` : value;
}

/**
 * Extracted affiliations are often "Department, Institution, City, ST, USA",
 * and several can be sent joined with ";". ORCID org names never match that
 * whole string, so split it into parts, drop address bits (postcodes, street
 * numbers, state or country codes) and match any remaining part. A digit alone
 * doesn't make an address: "Calmi2" is an institute.
 */
function affiliationTerms(raw: string): string[] {
  const terms = raw
    .split(/[;,]/)
    .map((part) => part.replace(/["\\]/g, "").replace(/\s+/g, " ").trim())
    .filter(
      (part) =>
        (part.match(/\p{L}/gu)?.length ?? 0) >= 3 &&
        !/\d{3,}/.test(part) &&
        !/^\p{Lu}{2,3}$/u.test(part),
    );

  return [...new Set(terms)].slice(0, 8);
}

export default defineEventHandler(async (event) => {
  const result = querySchema.safeParse(getQuery(event));
  if (!result.success) {
    throw createError({ statusCode: 400, message: "Invalid query parameters" });
  }

  const { givenName, familyName, affiliation } = result.data;

  setResponseHeader(event, "Cache-Control", "no-store");

  let q = `given-names:${quoteIfSpaced(givenName)} AND family-name:${quoteIfSpaced(familyName)}`;
  const terms = affiliationTerms(affiliation ?? "");
  if (affiliation?.trim() && terms.length === 0) {
    // Nothing searchable in the affiliation. Searching by name alone here would
    // return everyone with that name as "matching" the affiliation.
    return [];
  }
  if (terms.length > 0) {
    q += ` AND affiliation-org-name:(${terms.map((term) => `"${term}"`).join(" OR ")})`;
  }

  const response = await $fetch<OrcidExpandedResponse>(
    "https://pub.orcid.org/v3.0/expanded-search/",
    {
      query: { q, rows: 15, start: 0 },
      headers: { Accept: "application/json" },
    },
  );

  return (response["expanded-result"] ?? []).map((r) => ({
    orcidId: r["orcid-id"],
    givenName: r["given-names"] ?? "",
    familyName: r["family-names"] ?? "",
    affiliations: r["institution-name"] ?? [],
  }));
});
