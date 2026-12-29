// Deletes the list entries past Figshare's limits, after the user previewed
// and confirmed them on the publish step.
import { z } from "zod";
import type { Prisma } from "#shared/generated/client";
import {
  FIGSHARE_LIST_FIELDS,
  figshareExtras,
  trimFigshareLists,
} from "#shared/utils/figshareLimits";

const payloadSchema = z.object({
  posterIds: z.array(z.number().int().positive()).min(1).max(5000),
  field: z.enum(FIGSHARE_LIST_FIELDS),
  /** How many entries the preview listed. */
  count: z.number().int().positive(),
});

export default defineEventHandler(async (event) => {
  const session = await requireUserSession(event);
  const parsed = payloadSchema.safeParse(await readBody(event));

  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid request" });
  }

  const { posterIds, field, count } = parsed.data;
  const posters = await prisma.poster.findMany({
    where: {
      id: { in: posterIds },
      userId: session.user.id,
      status: { not: "published" },
    },
    include: { posterMetadata: true },
  });

  let found = 0;
  const updates = posters.flatMap(({ id, posterMetadata }) => {
    if (!posterMetadata) return [];

    const lists = figshareLists(posterMetadata);
    const extras = figshareExtras(lists).filter(
      (extra) => extra.field === field,
    );

    if (extras.length === 0) return [];

    found += extras.reduce((sum, { items }) => sum + items.length, 0);

    const kept = trimFigshareLists(lists, [field]);

    return prisma.posterMetadata.update({
      where: { posterId: id },
      data:
        field === "keywords"
          ? { subjects: kept.subjects }
          : field === "funding"
            ? {
                fundingReferences:
                  kept.fundingReferences as Prisma.InputJsonValue,
              }
            : { creators: kept.creators as Prisma.InputJsonValue },
    });
  });

  // Never delete more than the user saw.
  if (found !== count) {
    throw createError({
      statusCode: 409,
      statusMessage: "The metadata changed. Check the list again.",
    });
  }

  await prisma.$transaction(updates);

  return { removed: found };
});
