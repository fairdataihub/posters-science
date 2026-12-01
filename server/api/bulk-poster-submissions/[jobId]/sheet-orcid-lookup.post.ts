import { getBulkPosterSubmissionJobRepository } from "~~/server/utils/bulkPosterSubmissionJobs";
import { requireFeature } from "~~/server/utils/features";

/** The extraction API takes at most this many people per request. */
const MAX_PEOPLE = 200;

type LookupPerson = {
  given_name: string;
  family_name: string;
  affiliations: string[];
};

/**
 * ORCID iDs for creators a poster worksheet named. Extraction looks up ORCIDs
 * for the authors it reads, but worksheet authors replace those, so they go
 * through the same lookup: the extraction API's POST /orcid/lookup, which
 * needs an affiliation, one ORCID result and an exact name match. Returns one
 * ORCID URL or "" per person, in order. Nothing is stored here.
 */
export default defineEventHandler(
  async (event): Promise<{ orcids: string[] }> => {
    requireFeature("poster_sheet_mapping", event);
    const session = await requireDbUserSession(event);
    const jobId = getRouterParam(event, "jobId");

    if (!jobId) {
      throw createError({
        statusCode: 400,
        statusMessage: "Job id is required",
      });
    }

    const job = await getBulkPosterSubmissionJobRepository().getByIdForUser(
      jobId,
      session.user.id,
    );
    if (!job) {
      throw createError({
        statusCode: 404,
        statusMessage: "Bulk import not found",
      });
    }

    const { posterExtractionApi } = useRuntimeConfig(event);
    if (!posterExtractionApi) {
      throw createError({
        statusCode: 503,
        statusMessage: "ORCID lookup is not configured",
      });
    }

    const body = (await readBody<{ people?: LookupPerson[] }>(event)) ?? {};
    const people = (Array.isArray(body.people) ? body.people : []).map(
      (person) => ({
        given_name: String(person?.given_name ?? ""),
        family_name: String(person?.family_name ?? ""),
        affiliations: (Array.isArray(person?.affiliations)
          ? person.affiliations
          : []
        )
          .map(String)
          .filter(Boolean),
      }),
    );
    if (people.length > MAX_PEOPLE) {
      throw createError({
        statusCode: 413,
        statusMessage: `At most ${MAX_PEOPLE} people per lookup`,
      });
    }
    if (!people.length) return { orcids: [] };

    let response: Response;
    try {
      response = await fetch(`${posterExtractionApi}/orcid/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ people }),
        // ORCID allows 2 requests a second without API credentials.
        signal: AbortSignal.timeout(180_000),
      });
    } catch (error) {
      console.error("[sheet-orcid] extraction API unreachable", error);
      throw createError({
        statusCode: 502,
        statusMessage: "We couldn't reach the ORCID lookup. Try again later.",
      });
    }

    const result = (await response.json().catch(() => null)) as {
      orcids?: string[];
      error?: string;
    } | null;
    if (!response.ok || !Array.isArray(result?.orcids)) {
      throw createError({
        statusCode: 502,
        statusMessage: result?.error ?? "Could not look up ORCID iDs",
      });
    }

    return { orcids: result.orcids };
  },
);
