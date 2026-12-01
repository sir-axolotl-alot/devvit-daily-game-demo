/**
 * Shared constants and pure scoring rules.
 *
 * This module has no Reddit, DOM, or Redis dependency, so both browser and
 * server can import the same puzzle dimensions and feedback algorithm.
 */
export const WORD_LENGTH = 5;
export const MAX_GUESSES = 6;

/** One color category per character in a guess. */
export type LetterMark = 'correct' | 'present' | 'absent';

/** The server's feedback response for one accepted guess. */
export type GuessEvaluation = {
  guess: string;
  marks: LetterMark[];
  solved: boolean;
};

/**
 * Evaluate a guess using Wordle's two-pass duplicate-letter rules.
 *
 * Pass one marks exact-position matches and consumes those answer letters.
 * Pass two looks for remaining letters elsewhere in the answer, consuming
 * each match once. If the answer has one `A` and a guess has two, at most one
 * guessed `A` can be marked correct or present.
 */
export function evaluateGuess(guess: string, answer: string): GuessEvaluation {
  const marks: LetterMark[] = Array.from({ length: WORD_LENGTH }, () => 'absent');
  // Empty strings mark answer positions whose letters have already been used.
  const remaining = answer.split('');

  for (let index = 0; index < WORD_LENGTH; index += 1) {
    if (guess[index] === answer[index]) {
      marks[index] = 'correct';
      remaining[index] = '';
    }
  }

  for (let index = 0; index < WORD_LENGTH; index += 1) {
    // Exact matches were consumed in pass one, so skip them here.
    if (marks[index] === 'correct') continue;
    const matchIndex = remaining.indexOf(guess[index] ?? '');
    if (matchIndex >= 0) {
      marks[index] = 'present';
      remaining[matchIndex] = '';
    }
  }

  return { guess, marks, solved: guess === answer };
}
