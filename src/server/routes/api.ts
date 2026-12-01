import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import { evaluateGuess, MAX_GUESSES, WORD_LENGTH, type GuessEvaluation } from '../../shared/word-game';
import { isAllowedGuess } from '../game/allowed-words';
import { getPostAnswer, getPostDate, getScoreRootCommentId } from '../core/post';

/**
 * Game API boundary used by the browser in game.ts.
 *
 * Devvit supplies postId and userId through request context. We use both when
 * constructing Redis keys so each Redditor has independent progress for each
 * puzzle post. The secret answer is read only in this server module and never
 * included in a response.
 */
export const api = new Hono();

/** One player's saved state for one game post. Guess rows contain feedback. */
type StoredGame = { rows: GuessEvaluation[]; finished: boolean; won: boolean; started: boolean };
/** Use a fresh rows array when a Redis key has not been created yet. */
const emptyGame: StoredGame = { rows: [], finished: false, won: false, started: false };

/** Reddit comment fullnames use the t1_ prefix, unlike post t3_ fullnames. */
function isCommentId(id: string): id is `t1_${string}` {
  return id.startsWith('t1_');
}

/** JSON.parse can produce primitives, arrays, or objects, so narrow explicitly. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Load and validate a player's saved game.
 *
 * The key includes both post and user IDs. This prevents progress from one
 * puzzle post or one player from being reused for another. Stored data is
 * validated on read because Redis is a persistence boundary too.
 */
async function getStoredGame(postId: string, userId: string): Promise<StoredGame> {
  const serialized = await redis.get(`daily-word:game:${postId}:${userId}`);
  if (!serialized) return { ...emptyGame, rows: [] };

  const parsed: unknown = JSON.parse(serialized);
  if (!isRecord(parsed)) throw new Error('Stored Wordle state is invalid.');
  const value = parsed;
  if (
    !Array.isArray(value.rows) ||
    !value.rows.every(isGuessEvaluation) ||
    typeof value.finished !== 'boolean' ||
    typeof value.won !== 'boolean' ||
    typeof value.started !== 'boolean'
  ) {
    throw new Error('Stored Wordle state is invalid.');
  }
  return { rows: value.rows, finished: value.finished, won: value.won, started: value.started };
}

function isGuessEvaluation(value: unknown): value is GuessEvaluation {
  if (!isRecord(value)) return false;
  const row = value;
  return (
    typeof row.guess === 'string' &&
    /^[a-z]{5}$/.test(row.guess) &&
    Array.isArray(row.marks) &&
    row.marks.length === WORD_LENGTH &&
    row.marks.every((mark: unknown) => mark === 'correct' || mark === 'present' || mark === 'absent') &&
    typeof row.solved === 'boolean'
  );
}

/**
 * Bootstrap the expanded view with the puzzle date, rules, and this player's
 * saved rows. The answer is deliberately absent from the response.
 */
api.get('/puzzle', async (c) => {
  const postId = context.postId;
  if (!postId) return c.json({ error: 'This game must be opened from its Reddit post.' }, 400);
  const userId = context.userId;
  if (!userId) return c.json({ error: 'Sign in to play today’s puzzle.' }, 401);

  const date = await getPostDate(postId);
  if (!(await getPostAnswer(postId))) return c.json({ error: `No word is configured for ${date}.` }, 404);

  // Return this user's progress, but never the answer itself.
  const game = await getStoredGame(postId, userId);
  return c.json({ date, wordLength: WORD_LENGTH, maxGuesses: MAX_GUESSES, game });
});

/**
 * Validate and score one guess, then persist the updated game atomically as a
 * single JSON value. This makes the server the source of truth for attempts,
 * completion, and win state even if a client is modified.
 */
api.post('/guess', async (c) => {
  const postId = context.postId;
  if (!postId) return c.json({ error: 'Post context is missing.' }, 400);
  const userId = context.userId;
  if (!userId) return c.json({ error: 'Sign in to play today’s puzzle.' }, 401);

  // Reject malformed text before doing any game work. Normalizing here means
  // uppercase input and surrounding spaces behave like lowercase input.
  const body = await c.req.json<{ guess?: unknown }>();
  const guess = typeof body.guess === 'string' ? body.guess.trim().toLowerCase() : '';
  if (!/^[a-z]{5}$/.test(guess)) return c.json({ error: 'Enter a five-letter word.' }, 400);

  const answer = await getPostAnswer(postId);
  if (!answer) return c.json({ error: 'There is no configured word for this puzzle.' }, 404);
  const game = await getStoredGame(postId, userId);
  if (game.finished || game.rows.length >= MAX_GUESSES) {
    return c.json({ error: 'This puzzle is already complete.' }, 409);
  }
  // Always allow today's configured answer, even if it is unusual and absent
  // from the larger list of accepted player guesses.
  if (guess !== answer && !isAllowedGuess(guess)) {
    return c.json({ error: 'That word is not in the accepted word list.' }, 422);
  }

  // Only this server compares against the answer and decides whether the run
  // ends by solving the puzzle or using the final allowed attempt.
  const evaluation = evaluateGuess(guess, answer);
  const updatedGame: StoredGame = {
    rows: [...game.rows, evaluation],
    won: evaluation.solved,
    finished: evaluation.solved || game.rows.length + 1 === MAX_GUESSES,
    started: true,
  };
  await redis.set(`daily-word:game:${postId}:${userId}`, JSON.stringify(updatedGame));
  return c.json(evaluation);
});

/**
 * Publish a completed result only after the player explicitly asks to share.
 * Each validation step checks client-provided summary data against the saved
 * server game before using Devvit's user-action API to create a Reddit reply.
 */
api.post('/share-score', async (c) => {
  const postId = context.postId;
  const userId = context.userId;
  if (!postId || !userId) return c.json({ error: 'Sign in to share a score.' }, 401);

  // Sharing is a separate, explicit action from playing or finishing a game.
  const body = await c.req.json<{ date?: unknown; guesses?: unknown; won?: unknown }>();
  const guesses = body.guesses;
  const won = body.won;
  if (
    typeof body.date !== 'string' ||
    typeof guesses !== 'number' ||
    !Number.isInteger(guesses) ||
    typeof won !== 'boolean' ||
    guesses < 1 ||
    guesses > MAX_GUESSES
  ) {
    return c.json({ error: 'The score summary is invalid.' }, 400);
  }

  const date = await getPostDate(postId);
  if (body.date !== date) return c.json({ error: 'This score belongs to a different puzzle.' }, 400);

  const game = await getStoredGame(postId, userId);
  if (!game.finished || game.rows.length !== guesses || game.won !== won) {
    return c.json({ error: 'Finish today’s puzzle before sharing its score.' }, 400);
  }

  // Remember the created comment so repeated clicks do not publish duplicates.
  const shareKey = `daily-word:score-shared:${postId}:${userId}`;
  if (await redis.get(shareKey)) return c.json({ ok: true, alreadyShared: true });

  const rootId = await getScoreRootCommentId(postId);
  if (!rootId) return c.json({ error: 'The pinned score thread is not available.' }, 404);
  if (!isCommentId(rootId)) return c.json({ error: 'The pinned score thread id is invalid.' }, 500);

  // Reddit's Devvit rules require score replies to be user-authored and nested
  // under one pinned root comment. The explicit button click is the user's
  // consent to publish this spoiler-free summary as their account.
  const comment = await reddit.submitComment({
    id: rootId,
    text: `Wordle ${date}: ${won ? guesses : 'X'}/${MAX_GUESSES}\n\n${won ? 'Solved' : 'Not solved'} in ${guesses} ${guesses === 1 ? 'guess' : 'guesses'}.`,
    runAs: 'USER',
  });

  await redis.set(shareKey, comment.id);

  return c.json({ ok: true, alreadyShared: false, permalink: comment.permalink });
});
