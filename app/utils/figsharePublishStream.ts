// POST /api/release/figshare and read its server-sent events, for the single
// poster form and the bulk upload's Publish all.
import type { FigshareDraftReason } from "#shared/types/figsharePublishForm";

export type FigshareStreamEvent = {
  step: string;
  status: string;
  message?: string;
  data?: Record<string, unknown>;
};

export type FigsharePublishRequest = {
  posterId: string | number;
  licenseId: number;
  acceptTruncation?: boolean;
  categoryIds: number[];
  /**
   * Set when the form showed a private draft run, so the run stays a draft
   * even if an admin picked Live after the form loaded.
   */
  draftReason: FigshareDraftReason | null;
  /**
   * Set by the bulk upload's Publish all: the batch, and how many posters the
   * run still has after this one. The server emails the organizer when the
   * run's last request ends; the first request starts the run's email afresh.
   */
  bulkRun?: { jobId: string; remaining: number; first: boolean };
};

export type FigsharePublishData = {
  articleId?: number;
  doi?: string;
  url?: string;
  version?: number;
  underReview?: boolean;
  draftOnly?: boolean;
  draftReason?: FigshareDraftReason;
  privateUrl?: string;
};

export type FigsharePublishStreamResult =
  | { success: true; data: FigsharePublishData }
  | { success: false; error: string };

export async function publishPosterViaFigshareStream(
  body: FigsharePublishRequest,
  onEvent?: (event: FigshareStreamEvent) => void,
): Promise<FigsharePublishStreamResult> {
  let response: Response;

  try {
    response = await fetch("/api/release/figshare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        posterId: String(body.posterId),
        licenseId: body.licenseId,
        acceptTruncation: body.acceptTruncation ?? false,
        categoryIds: body.categoryIds,
        draftReason: body.draftReason,
        bulkJobId: body.bulkRun?.jobId,
        bulkRunRemaining: body.bulkRun?.remaining,
        bulkRunFirst: body.bulkRun?.first,
      }),
    });
  } catch (error) {
    return {
      success: false,
      error: (error as Error).message || "An unexpected error occurred",
    };
  }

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
  let result: FigsharePublishStreamResult | null = null;

  const consume = (part: string) => {
    const dataLine = part.split("\n").find((line) => line.startsWith("data: "));

    if (!dataLine) return;

    let event: FigshareStreamEvent;

    try {
      event = JSON.parse(dataLine.slice(6)) as FigshareStreamEvent;
    } catch {
      // skip malformed events
      return;
    }

    onEvent?.(event);

    if (event.step === "complete") {
      result = {
        success: true,
        data: (event.data ?? {}) as FigsharePublishData,
      };
    } else if (event.step === "error") {
      result = {
        success: false,
        error: event.message || "An error occurred",
      };
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const parts = buffer.split("\n\n");

      buffer = parts.pop() || "";
      parts.forEach(consume);
    }

    if (buffer.trim()) consume(buffer);
  } catch (error) {
    return (
      result ?? {
        success: false,
        error: (error as Error).message || "An unexpected error occurred",
      }
    );
  }

  return (
    result ?? {
      success: false,
      error: "Publication ended without a result",
    }
  );
}
