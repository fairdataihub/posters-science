// ROR ID validation using ISO 7064 MOD 97-10 checksum (same algorithm as IBAN).
// Format: leading 0 + 6 Crockford base32 chars + 2 decimal check digits.
// Assumes the caller has already confirmed the value is a ROR ID (via scheme or URL prefix).
// Handles two input forms: full URL (https://ror.org/XXXXXXXXX) or bare XXXXXXXXX.
// Algorithm sourced from https://github.com/ror-community/ror-api/blob/master/rorapi/management/commands/generaterorid.py
export function isValidRorIdFormat(value: string): boolean {
  const bare = value
    .replace(/.*ror\.org\//i, "")
    .trim()
    .toLowerCase();

  if (!/^0[0-9a-hj-km-np-tv-z]{6}[0-9]{2}$/.test(bare)) return false;

  const alphabet = "0123456789abcdefghjkmnpqrstvwxyz";
  let n = 0;

  for (const char of bare.substring(0, 7)) {
    n = n * 32 + alphabet.indexOf(char);
  }

  const checksum = (98 - ((n * 100) % 97)).toString().padStart(2, "0");

  return bare.substring(7) === checksum;
}
