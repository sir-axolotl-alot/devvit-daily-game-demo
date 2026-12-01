import dailyWords from './daily-words.json';
import { WORD_LENGTH } from '../../shared/word-game';

/**
 * Adapter between the editable date-to-answer JSON file and game code.
 * Keep schedule parsing here instead of scattering lookups through routes.
 * Both the scheduler and game use UTC dates, so a puzzle does not change with
 * each player's local timezone.
 */
export function getDailyAnswer(date: string): string | undefined {
  // The JSON file uses dates as object keys, such as "2026-12-01": "flame".
  const answer = Object.entries(dailyWords).find(([configuredDate]) => configuredDate === date)?.[1];
  if (typeof answer !== 'string') return undefined;

  // Normalize casing and whitespace, then enforce the five-letter game shape.
  const normalized = answer.trim().toLowerCase();
  if (!/^[a-z]+$/.test(normalized) || normalized.length !== WORD_LENGTH) {
    throw new Error(`Invalid daily word for ${date}: expected ${WORD_LENGTH} letters`);
  }
  return normalized;
}

export function getUtcDate(date = new Date()): string {
  // toISOString() is always UTC; the first ten characters are YYYY-MM-DD.
  return date.toISOString().slice(0, 10);
}
