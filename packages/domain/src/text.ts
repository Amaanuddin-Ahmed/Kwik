/**
 * Text validation rules shared identically between client and server (S03, A05).
 * - Preserves inclusive names (single name, initials, apostrophes, hyphens, Telugu/Devanagari/non-Latin).
 * - Counts bio length by user-perceived grapheme clusters (`Intl.Segmenter`) up to 150.
 * - Rejects invisible-only strings and dangerous control characters.
 * - Preserves roll numbers as raw text (leading zeros, case, slashes).
 */

export const MAX_BIO_GRAPHEMES = 150;
export const MAX_NAME_LENGTH = 120;
export const MAX_ROLL_LENGTH = 48;
export const MAX_BRANCH_LENGTH = 120;
export const MAX_PURPOSE_LENGTH = 240;

const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const INVISIBLE_ONLY_REGEX = /^[\s\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]*$/;

export function countGraphemes(text: string): number {
  if (!text) return 0;
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    let count = 0;
    for (const _ of segmenter.segment(text)) {
      count += 1;
    }
    return count;
  }
  return Array.from(text).length;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export function validateDisplayName(name: string): ValidationIssue | null {
  if (typeof name !== 'string') return { field: 'displayName', message: 'Enter your name for attendance.' };
  const trimmed = name.trim();
  if (!trimmed || INVISIBLE_ONLY_REGEX.test(trimmed)) {
    return { field: 'displayName', message: 'Enter a visible name — spaces or hidden characters alone cannot be used.' };
  }
  if (CONTROL_CHAR_REGEX.test(name)) {
    return { field: 'displayName', message: 'Remove unsupported control characters from your name.' };
  }
  if (countGraphemes(trimmed) > MAX_NAME_LENGTH) {
    return { field: 'displayName', message: `Keep your name within ${MAX_NAME_LENGTH} characters.` };
  }
  return null;
}

export function validateContactEmail(email: string): ValidationIssue | null {
  if (!email || email.trim() === '') return null; // Optional
  const trimmed = email.trim();
  if (CONTROL_CHAR_REGEX.test(trimmed)) {
    return { field: 'contactEmail', message: 'Remove unsupported characters from email.' };
  }
  if (trimmed.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed)) {
    return { field: 'contactEmail', message: 'Enter a valid email address or leave this field blank.' };
  }
  return null;
}

export function validatePhone(phone: string): ValidationIssue | null {
  if (!phone || phone.trim() === '') return null; // Optional
  const trimmed = phone.trim();
  if (CONTROL_CHAR_REGEX.test(trimmed)) {
    return { field: 'phone', message: 'Remove unsupported characters from phone number.' };
  }
  const digits = trimmed.replace(/[^\d]/g, '');
  if (digits.length < 7 || digits.length > 15) {
    return { field: 'phone', message: 'Enter a valid international phone number (7–15 digits) or leave blank.' };
  }
  if (!/^[+\d][\d\s()-]+$/.test(trimmed)) {
    return { field: 'phone', message: 'Use digits, spaces, hyphens, or a leading + for country code.' };
  }
  return null;
}

export function validateRollNumber(roll: string): ValidationIssue | null {
  if (!roll || roll.trim() === '') return null; // Optional unless event requires it
  if (CONTROL_CHAR_REGEX.test(roll)) {
    return { field: 'rollNumber', message: 'Remove unsupported control characters from roll number.' };
  }
  if (INVISIBLE_ONLY_REGEX.test(roll)) {
    return { field: 'rollNumber', message: 'Enter a valid roll number or leave it blank.' };
  }
  if (countGraphemes(roll.trim()) > MAX_ROLL_LENGTH) {
    return { field: 'rollNumber', message: `Keep roll number within ${MAX_ROLL_LENGTH} characters.` };
  }
  return null;
}

export function validateBio(bio: string): ValidationIssue | null {
  if (!bio) return null;
  if (CONTROL_CHAR_REGEX.test(bio)) {
    return { field: 'bio', message: 'Remove unsupported control characters from your bio.' };
  }
  const count = countGraphemes(bio);
  if (count > MAX_BIO_GRAPHEMES) {
    return { field: 'bio', message: `Bio is ${count}/${MAX_BIO_GRAPHEMES} characters. Shorten it to fit.` };
  }
  return null;
}

export function validatePurposeText(text: string): ValidationIssue | null {
  const trimmed = text.trim();
  if (!trimmed || INVISIBLE_ONLY_REGEX.test(trimmed)) {
    return { field: 'purpose', message: 'Explain briefly why the club needs this field.' };
  }
  if (CONTROL_CHAR_REGEX.test(text) || /<script|<iframe|javascript:/i.test(text)) {
    return { field: 'purpose', message: 'Use plain text only for purpose statements.' };
  }
  if (countGraphemes(trimmed) > MAX_PURPOSE_LENGTH) {
    return { field: 'purpose', message: `Keep purpose text within ${MAX_PURPOSE_LENGTH} characters.` };
  }
  return null;
}

/**
 * Normalises a roll number strictly for duplicate comparison WITHIN one institution.
 * Never drops leading zeros! Only trims outer spaces and uppercases ASCII letters.
 */
export function normaliseRollForInstitution(roll: string): string {
  return roll.trim().replace(/\s+/g, ' ').toUpperCase();
}

/**
 * Validates that a return/redirect path stays inside the app (S01 open-redirect defense).
 */
export function isSafeInternalRoute(route: string | null | undefined): boolean {
  if (!route || typeof route !== 'string') return false;
  if (route.length > 200) return false;
  if (!route.startsWith('/') || route.startsWith('//') || route.includes('\\')) return false;
  if (/^[a-zA-Z]+:/.test(route)) return false;
  return true;
}
