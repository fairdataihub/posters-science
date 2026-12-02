// Emails the organizer once a bulk Figshare publish run has finished.
//
// The browser drives a run, one /api/release/figshare request per poster, and
// stops at the first poster that fails. Each request says how many posters the
// run still has after it, so the server knows when the run's last request
// ends: the last poster finished, or a poster failed and stopped the run. That
// request sends the email after its response has ended, so it still goes out
// if the tab was closed while the last poster was publishing.
//
// BulkSubmission.figsharePublishEmailSentAt is claimed before sending, so each
// batch is emailed at most once even when two runs end together.
import { posterIdsFromBulkSubmissionSummary } from "~~/server/utils/bulkImportDashboard";
import { logwatch } from "~~/server/utils/logwatch";
import prisma from "~~/server/utils/prisma";
import { sendEmail } from "~~/server/utils/sendEmail";

export type BulkFigsharePublishCounts = {
  /** Published and public on Figshare. */
  published: number;
  /** Published on Figshare, held for the institution's review. */
  underReview: number;
  /** Private Figshare drafts (publishing paused or a draft-only site). */
  drafts: number;
  /** The poster that stopped the run, if one did. */
  failed: number;
  /** Not published anywhere yet and not counted above. */
  notPublished: number;
};

type BatchPosterRow = {
  id: number;
  status: string;
  figshareDeposition: { status: string } | null;
};

/**
 * Sorts the batch posters by their Figshare outcome. Posters already published
 * elsewhere (Zenodo) without a Figshare item are left out.
 */
export function countBulkFigsharePublishOutcomes(
  posters: BatchPosterRow[],
  failedPosterId: number | null,
): BulkFigsharePublishCounts {
  const counts: BulkFigsharePublishCounts = {
    published: 0,
    underReview: 0,
    drafts: 0,
    failed: 0,
    notPublished: 0,
  };

  for (const poster of posters) {
    const figshareStatus = poster.figshareDeposition?.status;

    if (figshareStatus === "published") counts.published += 1;
    else if (figshareStatus === "review") counts.underReview += 1;
    else if (poster.id === failedPosterId) counts.failed += 1;
    else if (figshareStatus === "draft" || figshareStatus === "draft-new") {
      counts.drafts += 1;
    } else if (poster.status !== "published") counts.notPublished += 1;
  }

  return counts;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll(String.fromCharCode(34), "&quot;")
    .replaceAll("'", "&#39;");
}

function plural(count: number, one: string, many: string) {
  return count === 1 ? one : many;
}

export function renderBulkFigsharePublishEmail(options: {
  givenName: string;
  batchName: string;
  counts: BulkFigsharePublishCounts;
  batchUrl: string;
}): { subject: string; html: string } {
  const { counts } = options;
  const name = options.givenName.trim()
    ? escapeHtml(options.givenName.trim())
    : "there";
  const batch = escapeHtml(options.batchName);
  const url = escapeHtml(options.batchUrl);

  const lines = [
    `<li><strong>${counts.published}</strong> published on Figshare</li>`,
  ];
  if (counts.underReview) {
    lines.push(
      `<li><strong>${counts.underReview}</strong> submitted to Figshare and waiting for your institution's review</li>`,
    );
  }
  if (counts.drafts) {
    lines.push(
      `<li><strong>${counts.drafts}</strong> saved as private Figshare ${plural(counts.drafts, "draft", "drafts")}</li>`,
    );
  }
  if (counts.failed) {
    lines.push(
      `<li><strong>${counts.failed}</strong> could not be published. Publishing stopped there, so you can fix it and run Publish all again.</li>`,
    );
  }
  if (counts.notPublished) {
    lines.push(
      `<li><strong>${counts.notPublished}</strong> not published yet</li>`,
    );
  }

  // A draft-only site (staging, local) or paused publishing leaves private
  // drafts, so nothing was published.
  const draftsOnly =
    !counts.failed &&
    !counts.published &&
    !counts.underReview &&
    !!counts.drafts;

  const intro = counts.failed
    ? `Publishing your batch <strong>${batch}</strong> to Figshare has stopped.`
    : draftsOnly
      ? `We've finished creating private Figshare drafts for your batch <strong>${batch}</strong>. Nothing was published.`
      : `We've finished publishing your batch <strong>${batch}</strong> to Figshare.`;

  const subject = counts.failed
    ? "Figshare publishing stopped for your poster batch - Posters.science"
    : draftsOnly
      ? "Your private Figshare drafts are ready - Posters.science"
      : "Your posters are published on Figshare - Posters.science";

  const heading = counts.failed
    ? "Figshare Publishing Stopped"
    : draftsOnly
      ? "Your Figshare Drafts Are Ready"
      : "Your Posters Are on Figshare";

  const html = `
<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
  <h2 style="color: #1a1a1a;">${heading}</h2>
  <p>Hi ${name},</p>
  <p>${intro}</p>
  <ul>
    ${lines.join("")}
  </ul>
  <div style="text-align: center; margin: 32px 0;">
    <a href="${url}"
       style="background-color: #4F46E5; color: #ffffff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold; display: inline-block;">
      View My Batch
    </a>
  </div>
  <p style="font-size: 13px; color: #666;">
    If the button doesn't work, copy and paste this link into your browser:<br/>
    <a href="${url}" style="color: #4F46E5; word-break: break-all;">${url}</a>
  </p>
  <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;" />
  <p style="font-size: 13px; color: #555;">~ Posters.science</p>
</div>
`;

  return { subject, html };
}

/**
 * Called by the last request of a bulk Figshare run. Emails the batch owner
 * unless this batch was already emailed. Nothing is sent in development,
 * which has no email provider: the email is logged instead.
 */
export async function notifyBulkFigsharePublishRunFinished(options: {
  userId: string;
  jobId: string;
  posterId: number;
  failed: boolean;
}): Promise<{ sent: boolean; reason?: string }> {
  const { userId, jobId, posterId } = options;
  const logContext = { purpose: "bulk-figshare-published", userId, jobId };

  const job = await prisma.bulkSubmission.findFirst({
    where: { id: jobId, userId },
    select: {
      id: true,
      name: true,
      submissionSummary: true,
      figsharePublishEmailSentAt: true,
      user: { select: { emailAddress: true, givenName: true } },
    },
  });

  if (!job) return { sent: false, reason: "job-not-found" };
  if (job.figsharePublishEmailSentAt) {
    return { sent: false, reason: "already-sent" };
  }

  const posterIds = posterIdsFromBulkSubmissionSummary(job.submissionSummary);
  if (!posterIds.includes(posterId)) {
    return { sent: false, reason: "poster-not-in-batch" };
  }

  // Claim the send so a second request cannot email the same batch.
  const claim = await prisma.bulkSubmission.updateMany({
    where: { id: job.id, figsharePublishEmailSentAt: null },
    data: { figsharePublishEmailSentAt: new Date() },
  });
  if (claim.count === 0) return { sent: false, reason: "already-sent" };

  const posters = await prisma.poster.findMany({
    where: { id: { in: posterIds }, userId },
    select: {
      id: true,
      status: true,
      figshareDeposition: { select: { status: true } },
    },
  });
  const counts = countBulkFigsharePublishOutcomes(
    posters,
    options.failed ? posterId : null,
  );

  const config = useRuntimeConfig();
  const siteEnv = config.siteEnv || config.public.siteEnv;
  const batchUrl = `${config.siteUrl}/share/new-bulk?${new URLSearchParams({
    jobId: job.id,
    bulkWizardStep: "publish",
    repository: "figshare",
  }).toString()}`;
  const { subject, html } = renderBulkFigsharePublishEmail({
    givenName: job.user.givenName,
    batchName: job.name,
    counts,
    batchUrl,
  });

  if (siteEnv === "development" || siteEnv === "dev") {
    logwatch.info({
      ...logContext,
      action: "bulk.figshare.email",
      message: "Figshare batch email skipped in development",
      subject,
      counts,
      batchUrl,
    });

    return { sent: false, reason: "development" };
  }

  try {
    await sendEmail({ to: job.user.emailAddress, subject, html, logContext });
  } catch (error) {
    // Release the claim so the next run that ends can try again.
    await prisma.bulkSubmission.update({
      where: { id: job.id },
      data: { figsharePublishEmailSentAt: null },
    });
    throw error;
  }

  return { sent: true };
}
