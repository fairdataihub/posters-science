// Starts Sign in with Figshare. The state carries a random value, also kept
// in a short-lived cookie, and the poster or bulk upload to return to. The
// callback checks both, so a sign-in link made by someone else cannot attach
// their Figshare account to this user.
import { randomBytes } from "node:crypto";
import { z } from "zod";

const querySchema = z.union([
  z.object({ posterId: z.string().regex(/^\d+$/) }),
  z.object({ bulkJobId: z.string().regex(FIGSHARE_BULK_JOB_ID) }),
]);

const FIGSHARE_STATE_COOKIE = "figshare_oauth_state";

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  await assertNotInMaintenance("figshare");

  if (!isFigshareOAuthConfigured()) {
    throw createError({
      statusCode: 503,
      statusMessage: "Sign in with Figshare is not available.",
    });
  }

  const parsed = querySchema.safeParse(getQuery(event));

  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Missing poster" });
  }

  let target: string;

  if ("bulkJobId" in parsed.data) {
    const job = await prisma.bulkSubmission.findFirst({
      where: { id: parsed.data.bulkJobId, userId: session.user.id },
      select: { id: true },
    });

    if (!job) {
      throw createError({
        statusCode: 404,
        statusMessage: "Bulk import not found",
      });
    }

    target = `${FIGSHARE_BULK_STATE_PREFIX}${job.id}`;
  } else {
    target = parsed.data.posterId;
  }

  const nonce = randomBytes(24).toString("base64url");

  setCookie(event, FIGSHARE_STATE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: "lax",
    secure: !import.meta.dev,
    path: "/api/figshare",
    maxAge: 10 * 60,
  });

  return sendRedirect(event, figshareAuthorizeUrl(`${nonce}.${target}`));
});
