/** Four times ARVO's 2,500 characters (title, body and captions together). */
export const MAX_SUBMISSION_ABSTRACT_CHARS = 10_000;

export function submissionAbstractTooLongMessage(length: number): string {
  return `Submission abstract is ${length.toLocaleString("en-US")} characters; the limit is ${MAX_SUBMISSION_ABSTRACT_CHARS.toLocaleString("en-US")}.`;
}
