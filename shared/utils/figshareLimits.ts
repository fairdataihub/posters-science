// Limits on the Figshare export. Complete source metadata is retained.
export const FIGSHARE_AUTHORS_MAX = 100;
export const FIGSHARE_AFFILIATIONS_MAX = 10;
export const FIGSHARE_KEYWORDS_MAX = 100;
export const FIGSHARE_FUNDING_MAX = 100;
export const FIGSHARE_KEYWORD_CHARS_MAX = 2000;
export const FIGSHARE_FUNDING_CHARS_MAX = 2000;

/** Stay within the character budget without leaving half a surrogate pair. */
export function limitFigshareText(text: string, max: number): string {
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}
