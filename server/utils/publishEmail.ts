// Emails the organizer when a bulk batch's Publish all to Zenodo or Figshare
// finishes. Single posters are not emailed: the uploader is on the page.
//
// A bulk run is driven by the browser, one /api/release/<repository> request
// per poster, and it stops at the first poster that fails. Each request says
// how many posters the run still has after it, so the server knows when the
// run's last request ends: the last poster finished, or a poster failed and
// stopped the run. That request sends the email after its response has ended,
// so it still goes out if the tab was closed while the last poster was
// publishing.
//
// Each batch has a sent-at per repository. It is claimed before sending, so a
// run is emailed at most once even when two of its requests end together, and
// cleared when a new run starts, so every run gets its own email.
import { posterIdsFromBulkSubmissionSummary } from "~~/server/utils/bulkImportDashboard";
import { logwatch } from "~~/server/utils/logwatch";
import prisma from "~~/server/utils/prisma";
import { sendEmail } from "~~/server/utils/sendEmail";

export type PublishRepository = "zenodo" | "figshare";

const REPOSITORY_NAME: Record<PublishRepository, string> = {
  zenodo: "Zenodo",
  figshare: "Figshare",
};

/** The batch column that records when each repository's run email was sent. */
const SENT_AT_FIELD = {
  zenodo: "zenodoPublishEmailSentAt",
  figshare: "figsharePublishEmailSentAt",
} as const satisfies Record<PublishRepository, string>;

export type BulkPublishCounts = {
  /** Published and public on the repository. */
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
  zenodoDepositions: { status: string } | null;
};

/**
 * Sorts the batch posters by their outcome on one repository. Posters already
 * published on the other repository are left out.
 */
export function countBulkPublishOutcomes(
  repository: PublishRepository,
  posters: BatchPosterRow[],
  failedPosterId: number | null,
): BulkPublishCounts {
  const counts: BulkPublishCounts = {
    published: 0,
    underReview: 0,
    drafts: 0,
    failed: 0,
    notPublished: 0,
  };

  for (const poster of posters) {
    const deposition =
      repository === "figshare"
        ? poster.figshareDeposition
        : poster.zenodoDepositions;
    const status = deposition?.status;

    if (status === "published") counts.published += 1;
    else if (status === "review") counts.underReview += 1;
    else if (poster.id === failedPosterId) counts.failed += 1;
    else if (status === "draft" || status === "draft-new") {
      // Only Figshare leaves drafts on purpose. A Zenodo draft is a
      // publication that did not finish, so it is not published yet.
      if (repository === "figshare") counts.drafts += 1;
      else if (poster.status !== "published") counts.notPublished += 1;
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

/** The shared look of every publish email. Body parts are already HTML. */
function publishEmailLayout(options: {
  heading: string;
  givenName: string;
  body: string[];
  buttonLabel: string;
  url: string;
}): string {
  const name = options.givenName.trim()
    ? escapeHtml(options.givenName.trim())
    : "there";
  const url = escapeHtml(options.url);

  return `
<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
  <h2 style="color: #1a1a1a;">${escapeHtml(options.heading)}</h2>
  <p>Hi ${name},</p>
  ${options.body.join("\n  ")}
  <div style="text-align: center; margin: 32px 0;">
    <a href="${url}"
       style="background-color: #4F46E5; color: #ffffff; padding: 12px 24px; border-radius: 6px; text-decoration: none; font-weight: bold; display: inline-block;">
      ${escapeHtml(options.buttonLabel)}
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
}

export function renderBulkPublishEmail(options: {
  repository: PublishRepository;
  givenName: string;
  batchName: string;
  counts: BulkPublishCounts;
  batchUrl: string;
}): { subject: string; html: string } {
  const { counts } = options;
  const site = REPOSITORY_NAME[options.repository];
  const batch = escapeHtml(options.batchName);

  const lines = [
    `<li><strong>${counts.published}</strong> published on ${site}</li>`,
  ];
  if (counts.underReview) {
    lines.push(
      `<li><strong>${counts.underReview}</strong> submitted to ${site} and waiting for your institution's review</li>`,
    );
  }
  if (counts.drafts) {
    lines.push(
      `<li><strong>${counts.drafts}</strong> saved as private ${site} ${plural(counts.drafts, "draft", "drafts")}</li>`,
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
    ? `Publishing your batch <strong>${batch}</strong> to ${site} has stopped.`
    : draftsOnly
      ? `We've finished creating private ${site} drafts for your batch <strong>${batch}</strong>. Nothing was published.`
      : `We've finished publishing your batch <strong>${batch}</strong> to ${site}.`;

  const subject = counts.failed
    ? `${site} publishing stopped for your poster batch - Posters.science`
    : draftsOnly
      ? `Your private ${site} drafts are ready - Posters.science`
      : `Your posters are published on ${site} - Posters.science`;

  const heading = counts.failed
    ? `${site} Publishing Stopped`
    : draftsOnly
      ? `Your ${site} Drafts Are Ready`
      : `Your Posters Are on ${site}`;

  const html = publishEmailLayout({
    heading,
    givenName: options.givenName,
    body: [`<p>${intro}</p>`, `<ul>${lines.join("")}</ul>`],
    buttonLabel: "View My Batch",
    url: options.batchUrl,
  });

  return { subject, html };
}

function isDevelopmentSite() {
  const config = useRuntimeConfig();
  const siteEnv = config.siteEnv || config.public.siteEnv;

  return siteEnv === "development" || siteEnv === "dev";
}

/**
 * Sends a publish email. Nothing is sent in development, which has no email
 * provider: the email is logged instead, with its recipient domain only.
 */
async function deliverPublishEmail(options: {
  to: string;
  subject: string;
  html: string;
  logContext: Record<string, unknown>;
  details: Record<string, unknown>;
}): Promise<{ sent: boolean; reason?: string }> {
  if (isDevelopmentSite()) {
    logwatch.info({
      ...options.logContext,
      ...options.details,
      action: "publish.email",
      message: "Publish email skipped in development",
      subject: options.subject,
      recipientDomain: options.to.split("@")[1] ?? "unknown",
    });

    return { sent: false, reason: "development" };
  }

  await sendEmail({
    to: options.to,
    subject: options.subject,
    html: options.html,
    logContext: options.logContext,
  });

  return { sent: true };
}

/**
 * Called by the first request of a bulk run, before it publishes: the run
 * gets its own email even if an earlier run of this batch was emailed.
 */
export async function startBulkPublishRun(options: {
  repository: PublishRepository;
  userId: string;
  jobId: string;
}) {
  await prisma.bulkSubmission.updateMany({
    where: { id: options.jobId, userId: options.userId },
    data: { [SENT_AT_FIELD[options.repository]]: null },
  });
}

/**
 * Called by the last request of a bulk run. Emails the batch owner unless
 * this run was already emailed.
 */
export async function notifyBulkPublishRunFinished(options: {
  repository: PublishRepository;
  userId: string;
  jobId: string;
  posterId: number;
  failed: boolean;
}): Promise<{ sent: boolean; reason?: string }> {
  const { repository, userId, jobId, posterId } = options;
  const sentAtField = SENT_AT_FIELD[repository];
  const logContext = { purpose: `bulk-${repository}-published`, userId, jobId };

  const job = await prisma.bulkSubmission.findFirst({
    where: { id: jobId, userId },
    select: {
      id: true,
      name: true,
      submissionSummary: true,
      figsharePublishEmailSentAt: true,
      zenodoPublishEmailSentAt: true,
      user: { select: { emailAddress: true, givenName: true } },
    },
  });

  if (!job) return { sent: false, reason: "job-not-found" };
  if (job[sentAtField]) return { sent: false, reason: "already-sent" };

  const posterIds = posterIdsFromBulkSubmissionSummary(job.submissionSummary);
  if (!posterIds.includes(posterId)) {
    return { sent: false, reason: "poster-not-in-batch" };
  }

  // Claim the send so a second request cannot email the same run.
  const claim = await prisma.bulkSubmission.updateMany({
    where: { id: job.id, [sentAtField]: null },
    data: { [sentAtField]: new Date() },
  });
  if (claim.count === 0) return { sent: false, reason: "already-sent" };

  const posters = await prisma.poster.findMany({
    where: { id: { in: posterIds }, userId },
    select: {
      id: true,
      status: true,
      figshareDeposition: { select: { status: true } },
      zenodoDepositions: { select: { status: true } },
    },
  });
  const counts = countBulkPublishOutcomes(
    repository,
    posters,
    options.failed ? posterId : null,
  );

  const config = useRuntimeConfig();
  const batchUrl = `${config.siteUrl}/share/new-bulk?${new URLSearchParams({
    jobId: job.id,
    bulkWizardStep: "publish",
    repository,
  }).toString()}`;
  const { subject, html } = renderBulkPublishEmail({
    repository,
    givenName: job.user.givenName,
    batchName: job.name,
    counts,
    batchUrl,
  });

  try {
    return await deliverPublishEmail({
      to: job.user.emailAddress,
      subject,
      html,
      logContext,
      details: { counts, batchUrl },
    });
  } catch (error) {
    // Release the claim so the next run that ends can try again.
    await prisma.bulkSubmission.update({
      where: { id: job.id },
      data: { [sentAtField]: null },
    });
    throw error;
  }
}

/**
 * Called once a publish request's response has ended. The last request of a
 * bulk run, or one that stopped it, emails the organizer. Never throws: the
 * poster is already published, so a failed email is only logged.
 */
export async function sendPublishEmailAfterRequest(options: {
  repository: PublishRepository;
  userId: string;
  posterId: number;
  succeeded: boolean;
  bulkJobId?: string | null;
  bulkRunRemaining?: number | null;
}) {
  const { repository, userId, posterId, bulkJobId } = options;
  // The browser stops a bulk run at the first failure, so a failure or the
  // run's last poster ends it.
  if (!bulkJobId || (options.succeeded && options.bulkRunRemaining !== 0)) {
    return;
  }

  try {
    await notifyBulkPublishRunFinished({
      repository,
      userId,
      jobId: bulkJobId,
      posterId,
      failed: !options.succeeded,
    });
  } catch (error) {
    logwatch.error({
      action: "publish.email",
      message: `Could not email the organizer about ${REPOSITORY_NAME[repository]} publishing: ${error instanceof Error ? error.message : String(error)}`,
      userId,
      posterId,
      jobId: bulkJobId,
    });
  }
}
