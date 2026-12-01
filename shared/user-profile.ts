/** Canonical identity keys are persisted as UTF-8 bytes, never compared using an
 * accent-insensitive SQL collation. Preserve display spelling separately. */
export const usernameKey = (value: string) => value.normalize('NFKC').trim().toLowerCase();
export const emailKey = (value: string) => value.normalize('NFKC').trim().toLowerCase();

export const USERNAME_MAX_LENGTH = 20;
const LEGACY_USERNAME_MAX_LENGTH = 100;
export function validUsername(value: string, maxLength = USERNAME_MAX_LENGTH) {
  const display = value.normalize('NFKC').trim();
  const key = usernameKey(display);
  return display.length <= LEGACY_USERNAME_MAX_LENGTH && key.length <= LEGACY_USERNAME_MAX_LENGTH &&
    Array.from(display).length <= maxLength && /^[\p{L}\p{N}._@-]+$/u.test(display);
}

export function validEmail(value: string) {
  return value.length <= 254 && /^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f]+\.[^\s@\x00-\x1f\x7f]+$/.test(value);
}

export const personNameCharacters = (value: string) => value.replace(/[^\p{L}\p{M} '’-]/gu, '');
export function validPersonName(value: string) {
  return value.length <= 100 && /\p{L}/u.test(value) && personNameCharacters(value) === value;
}

export function normalizeCi(value: string) {
  const text = value.trim();
  if (!text) return null;
  if (!/^[0-9]{7,8}$/.test(text)) throw Error('CI');
  return text;
}
