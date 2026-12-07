/**
 * Extraction can put an author's contact email among their name identifiers
 * (scheme "contact"). A name identifier must be a persistent ID (an ORCID, or
 * a ROR for an organization), so the grid and the validator both leave
 * contact entries out. They stay in the stored metadata until the poster is
 * saved; publishing ignores them.
 */

type NameIdentifierLike = {
  nameIdentifier?: unknown;
  nameIdentifierScheme?: unknown;
};

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function isContactNameIdentifier(id: NameIdentifierLike): boolean {
  return (
    text(id.nameIdentifierScheme).toLowerCase() === "contact" ||
    text(id.nameIdentifier).includes("@")
  );
}

export function isOrcidNameIdentifier(id: NameIdentifierLike): boolean {
  return (
    text(id.nameIdentifierScheme).toUpperCase() === "ORCID" ||
    text(id.nameIdentifier).includes("orcid.org")
  );
}

/** The identifiers worth showing, ORCID first, with contact entries left out. */
export function personNameIdentifiers<T extends NameIdentifierLike>(
  ids: readonly T[],
): T[] {
  const kept = ids.filter((id) => !isContactNameIdentifier(id));
  const orcid = kept.findIndex(isOrcidNameIdentifier);
  if (orcid > 0) kept.unshift(...kept.splice(orcid, 1));

  return kept;
}
