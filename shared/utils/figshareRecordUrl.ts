import { resolveDoiUrl } from "./doi";

/**
 * The public page of a poster's published Figshare item: its DOI, or the
 * Figshare URL when Figshare gave no DOI. Null until the item is published.
 */
export function figsharePublishedUrl(
  deposition:
    | {
        status: string;
        lastPublishedDoi?: string | null;
        publicUrl?: string | null;
      }
    | null
    | undefined,
): string | null {
  if (!deposition || deposition.status !== "published") return null;

  const doi = deposition.lastPublishedDoi?.trim();

  if (doi) return resolveDoiUrl(doi);

  return deposition.publicUrl?.trim() || null;
}
