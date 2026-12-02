import { requireOwnedBulkJob } from "~~/server/utils/bulkPosterSheetPending";
import prisma from "~~/server/utils/prisma";
import { postToSlack, slackText } from "~~/server/utils/slackText";

const MAX_MESSAGE_LENGTH = 2000;

/**
 * The organizer asks the team about their poster data from the Review Posters
 * spreadsheet (step 5): something missing or mapped wrong. Puts the batch on a
 * data_review hold (it stays on that step with its poster data locked until an
 * admin releases it in Admin > Submission holds) and pings the team on Slack.
 */
export default defineEventHandler(
  async (event): Promise<{ heldAt: string }> => {
    const job = await requireOwnedBulkJob(event);
    const { user } = await requireUserSession(event);
    const body = await readBody<{ message?: unknown; contactEmail?: unknown }>(
      event,
    );
    const message =
      typeof body?.message === "string" ? body.message.trim() : "";
    if (!message || message.length > MAX_MESSAGE_LENGTH) {
      throw createError({
        statusCode: 400,
        statusMessage: message
          ? `Keep your message under ${MAX_MESSAGE_LENGTH.toLocaleString("en-US")} characters`
          : "Tell us what's missing or wrong",
      });
    }
    const contactEmail =
      typeof body?.contactEmail === "string" ? body.contactEmail.trim() : "";
    if (
      contactEmail &&
      (contactEmail.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail))
    ) {
      throw createError({
        statusCode: 400,
        statusMessage: "Enter a valid email address",
      });
    }

    // Only a batch that isn't held already: one update, no read-then-write gap.
    const heldAt = new Date();
    const { count } = await prisma.bulkSubmission.updateMany({
      where: { id: job.id, worksheetHeldAt: null },
      data: {
        worksheetHeldAt: heldAt,
        worksheetHoldReason: "data_review",
        worksheetHoldPlatform: null,
        worksheetHoldProblems: [message],
        worksheetHoldEmail: contactEmail || user.emailAddress,
      },
    });
    if (!count) {
      throw createError({
        statusCode: 409,
        statusMessage: "This batch is already on hold with us",
      });
    }

    const due = new Date(heldAt.getTime() + 7 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    const name = `${user.givenName ?? ""} ${user.familyName ?? ""}`.trim();
    // A failed post is logged, not shown: the hold and the message are in
    // Admin > Submission holds.
    const posted = await postToSlack(
      useRuntimeConfig(event).slackWebhookUrl,
      [
        `*Poster data review* · reply by ${due}`,
        `Organizer: ${slackText(name || "Unknown")} (${slackText(contactEmail || user.emailAddress)})`,
        `Batch: ${slackText(job.name)}`,
        `> ${slackText(message).replaceAll("\n", "\n> ")}`,
      ].join("\n"),
    );
    if (posted) {
      await prisma.bulkSubmission.update({
        where: { id: job.id },
        data: { posterPlatformDetailsSubmittedToSlack: true },
      });
    }

    return { heldAt: heldAt.toISOString() };
  },
);
