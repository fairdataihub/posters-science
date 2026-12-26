// Publishes a poster to the user's Figshare account, streaming each step to
// the browser as server-sent events (same shape as /api/release/zenodo).
import { z } from "zod";
import {
  sendPublishEmailAfterRequest,
  startBulkPublishRun,
} from "~~/server/utils/publishEmail";

const payloadSchema = z.object({
  posterId: z.coerce.number().int().positive(),
  acceptTruncation: z.boolean().default(false),
  licenseId: z.number().int().positive(),
  categoryIds: z.array(z.number().int().positive()).min(1).max(50),
  // Set when the form showed a private draft run. It can only keep a run a
  // draft, never make it publish.
  draftReason: z.enum(["maintenance", "site"]).nullish(),
  // Sent by the bulk upload's Publish all: the batch and how many posters the
  // run still has after this one. The run's last request emails the organizer;
  // its first request starts the run's email afresh.
  bulkJobId: z.string().min(1).max(64).nullish(),
  bulkRunRemaining: z.number().int().min(0).nullish(),
  bulkRunFirst: z.boolean().nullish(),
});

// One publication per poster at a time, so two tabs cannot both create an
// item. In memory, enough for the single app server.
const inFlight = new Set<number>();

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const userId = session.user.id;

  await assertNotInMaintenance("figshare");

  const parsed = payloadSchema.safeParse(await readBody(event));

  if (!parsed.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Choose a license and at least one category.",
    });
  }

  const {
    posterId,
    acceptTruncation,
    licenseId,
    categoryIds,
    draftReason,
    bulkJobId,
    bulkRunRemaining,
    bulkRunFirst,
  } = parsed.data;

  // Before the in-flight mark, so a failed write can't leave it set.
  if (bulkJobId && bulkRunFirst) {
    await startBulkPublishRun({
      repository: "figshare",
      userId,
      jobId: bulkJobId,
    });
  }

  if (inFlight.has(posterId)) {
    throw createError({
      statusCode: 409,
      statusMessage: "This poster is already being published. Please wait.",
    });
  }

  inFlight.add(posterId);

  setResponseHeaders(event, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  const { res } = event.node;
  let clientConnected = true;

  res.on("close", () => {
    clientConnected = false;
  });

  const sendEvent = (data: Record<string, unknown>) => {
    if (clientConnected && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    }
  };

  let succeeded = false;

  try {
    const result = await beginFigsharePublication({
      posterId,
      acceptTruncation,
      userId,
      categoryIds,
      licenseId,
      expectedDraftReason: draftReason ?? null,
      onProgress: (progress) => sendEvent(progress),
    });

    if (result.success) {
      succeeded = true;
      const { draftOnly, draftReason, underReview } = result.data;

      logwatch.info({
        action: "figshare.publish",
        message: draftOnly
          ? `Created a private Figshare draft (${draftReason === "maintenance" ? "publishing paused" : "draft-only site"})`
          : underReview
            ? "Submitted to Figshare, waiting for the institution's review"
            : "Published to Figshare",
        userId,
        posterId,
        articleId: result.data.articleId,
      });

      sendEvent({
        step: "complete",
        status: "completed",
        message: draftOnly
          ? "Private draft ready on Figshare"
          : underReview
            ? "Submitted to Figshare for review"
            : "Successfully published to Figshare!",
        data: result.data,
      });
    } else {
      logwatch.warn({
        action: "figshare.publish",
        message: `Figshare publication failed: ${result.error}`,
        userId,
        posterId,
      });

      sendEvent({ step: "error", status: "error", message: result.error });
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);

    logwatch.error({
      action: "figshare.publish",
      message: `Unexpected error during Figshare publication: ${detail}`,
      userId,
      posterId,
    });

    sendEvent({
      step: "error",
      status: "error",
      message: `Unexpected error during publication: ${detail}`,
    });
  } finally {
    inFlight.delete(posterId);
  }

  if (!res.writableEnded) res.end();

  // After the response has ended, so the email still goes out if the tab
  // closed while this poster was publishing.
  await sendPublishEmailAfterRequest({
    repository: "figshare",
    userId,
    posterId,
    succeeded,
    bulkJobId,
    bulkRunRemaining,
  });
});
