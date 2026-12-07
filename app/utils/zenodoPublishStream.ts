import { resolveDoiUrl } from "#shared/utils/doi";
import { normalizeZenodoRecordWebUrl } from "#shared/utils/zenodoRecordWebUrl";

export type ZenodoStreamEvent = {
  step: string;
  status: string;
  message?: string;
  error?: string;
  data?: Record<string, unknown>;
};

export type ZenodoPublishRequest = {
  posterId: string;
  mode?: "new" | "existing";
  existingDepositionId?: number;
  license?: string;
  version?: string;
  /**
   * Set by the bulk upload's Publish all: the batch, how many posters the run
   * still has after this one, and whether this is its first. The server
   * emails the organizer when the run's last request ends.
   */
  bulkRun?: { jobId: string; remaining: number; first: boolean };
};

export type ZenodoPublishStreamResult = {
  success: boolean;
  error?: string;
  recordUrl?: string;
};

function recordUrlFromEventData(
  data: Record<string, unknown> | undefined,
): string | undefined {
  if (!data) return undefined;

  const url = data.recordUrl;
  if (typeof url === "string" && /^https?:\/\//i.test(url.trim())) {
    return url.trim();
  }

  const doi = data.doi;
  if (typeof doi === "string" && doi.trim()) {
    return resolveDoiUrl(doi);
  }

  return normalizeZenodoRecordWebUrl(typeof url === "string" ? url : undefined);
}

/** POST /api/release/zenodo and consume the SSE response until complete or error. */
export async function publishPosterViaZenodoStream(
  body: ZenodoPublishRequest,
): Promise<ZenodoPublishStreamResult> {
  const response = await fetch("/api/release/zenodo", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({
      posterId: body.posterId,
      mode: body.mode ?? "new",
      existingDepositionId: body.existingDepositionId,
      license: body.license || undefined,
      version: body.version,
      bulkJobId: body.bulkRun?.jobId,
      bulkRunRemaining: body.bulkRun?.remaining,
      bulkRunFirst: body.bulkRun?.first,
    }),
  });

  if (!response.ok || !response.body) {
    const detail = (await response.json().catch(() => null)) as {
      statusMessage?: string;
      message?: string;
    } | null;

    return {
      success: false,
      error:
        detail?.statusMessage ||
        detail?.message ||
        `Request failed (${response.status} ${response.statusText})`,
    };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let lastError: string | undefined;
  let recordUrl: string | undefined;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() || "";

    for (const part of parts) {
      const dataLine = part.split("\n").find((line) => line.startsWith("data: "));
      if (!dataLine) continue;

      try {
        const event = JSON.parse(dataLine.slice(6)) as ZenodoStreamEvent;
        if (event.step === "complete") {
          recordUrl = recordUrlFromEventData(event.data);
          return { success: true, recordUrl };
        }
        if (event.step === "error") {
          lastError = event.message || event.error || "Publication failed";
        }
      } catch {
        // skip malformed events
      }
    }
  }

  if (lastError) {
    return { success: false, error: lastError };
  }

  return { success: false, error: "Publication ended without a result" };
}
