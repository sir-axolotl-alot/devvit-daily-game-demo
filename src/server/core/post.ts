import { redis, reddit } from '@devvit/web/server';
import { getDailyAnswer, getUtcDate } from '../config/words';

/**
 * Redis key namespaces used by post creation and the game API.
 *
 * A game post's date, answer, score post, and score-root comment are snapshots
 * attached to that post. The date-to-post key points only to the canonical
 * scheduled puzzle; extra moderator demo posts do not overwrite it.
 */
const ROOT_COMMENT_KEY_PREFIX = 'daily-word:score-root:';
const POST_DATE_KEY_PREFIX = 'daily-word:date:';
const DAILY_POST_KEY_PREFIX = 'daily-word:post:';
const POST_ANSWER_KEY_PREFIX = 'daily-word:answer:';
const SCORE_POST_KEY_PREFIX = 'daily-word:score-post:';
const CURRENT_SCORE_POST_KEY = 'daily-word:current-score-post';
const GAME_STATE_KEY_PREFIX = 'daily-word:game:';

type CreateDailyPostOptions = {
  /** An answer supplied by the moderator form instead of the date schedule. */
  answer?: string;
  /** Preserve the canonical daily post and create an additional puzzle. */
  forceNew?: boolean;
};

/**
 * Create one game post and its score aggregation post.
 *
 * The scheduler and moderator tools share this function so they use the same
 * answer validation, sticky-post rotation, and Redis metadata. Normal daily
 * creation is idempotent: repeated scheduler calls return the canonical post
 * already stored for the date. `forceNew` is reserved for moderator demos.
 */
export async function createDailyPost(
  date = getUtcDate(),
  options: CreateDailyPostOptions = {}
): Promise<{ id: string; scorePostId: string }> {
  // The date index is the idempotency check for the scheduled daily post.
  // Forced demo posts intentionally bypass it and do not replace its value.
  const existingPostId = await redis.get(`${DAILY_POST_KEY_PREFIX}${date}`);
  if (existingPostId && !options.forceNew) {
    const scorePostId = await redis.get(`${SCORE_POST_KEY_PREFIX}${existingPostId}`);
    if (scorePostId) return { id: existingPostId, scorePostId };
  }

  // Custom demo answers take precedence. Otherwise use the editable schedule.
  // Validate here as a final server-side boundary, even if the form validated.
  const answer = options.answer?.trim().toLowerCase() ?? getDailyAnswer(date);
  if (!answer) throw new Error(`No daily word configured for ${date}`);
  if (!/^[a-z]{5}$/.test(answer)) throw new Error('The answer must be exactly five English letters.');

  // This is the playable Devvit post. Its answer remains server-side in Redis.
  const post = await reddit.submitCustomPost({
    title: `Daily Word - ${date}${options.forceNew ? ' (Demo puzzle)' : ''}`,
    textFallback: { text: 'A new five-letter challenge is ready. Open the post to play.' },
  });

  // Keep discussion in a text score post, separate from the interactive game.
  // Each puzzle gets its own thread so scores from different words do not mix.
  const scorePost = await reddit.submitPost({
    title: `Daily Word Scores - ${date}`,
    text: `Scores for the puzzle: ${post.permalink}\n\nOpen the puzzle and use Share score to add your result below.`,
  });

  // Reddit provides a limited number of sticky slots. Keep the newest Daily
  // Word score post in slot one, and only unpin the previous post tracked by
  // this app. Other moderators' pinned posts are left untouched.
  const previousScorePostId = await redis.get(CURRENT_SCORE_POST_KEY);
  if (previousScorePostId && isPostId(previousScorePostId)) {
    try {
      const previousScorePost = await reddit.getPostById(previousScorePostId);
      await previousScorePost.unsticky();
    } catch (error) {
      console.warn('Could not unpin the previous Daily Word score post:', error);
    }
  }
  await scorePost.sticky(1);

  // All player score comments reply to this single root, keeping repetitive
  // results nested together instead of filling the subreddit comment list.
  const root = await reddit.submitComment({
    id: scorePost.id,
    text: '**Share your score as a reply to this pinned comment.**\n\nUse Share score in the game to post a spoiler-free result.',
  });

  // `true` asks Devvit to sticky the distinguished moderator comment at the
  // top of its post. The score-share endpoint uses this comment's t1_ ID.
  await root.distinguish(true);

  // Save snapshots only after the Reddit objects exist. Later edits to the
  // schedule cannot silently change an already-created or custom demo puzzle.
  await Promise.all([
    redis.set(`${ROOT_COMMENT_KEY_PREFIX}${post.id}`, root.id),
    redis.set(`${POST_DATE_KEY_PREFIX}${post.id}`, date),
    redis.set(`${POST_ANSWER_KEY_PREFIX}${post.id}`, answer),
    redis.set(`${SCORE_POST_KEY_PREFIX}${post.id}`, scorePost.id),
    redis.set(CURRENT_SCORE_POST_KEY, scorePost.id),
    ...(!options.forceNew ? [redis.set(`${DAILY_POST_KEY_PREFIX}${date}`, post.id)] : []),
  ]);

  return { id: post.id, scorePostId: scorePost.id };
}

/** Reddit's post fullname prefix. This guards the unsticky lookup. */
function isPostId(id: string): id is `t3_${string}` {
  return id.startsWith('t3_');
}

/** Return a post's saved puzzle date, falling back for older stored posts. */
export async function getPostDate(postId: string): Promise<string> {
  return (await redis.get(`${POST_DATE_KEY_PREFIX}${postId}`)) ?? getUtcDate();
}

/**
 * Read the answer snapshot for a post. The schedule fallback supports posts
 * created before answer snapshots were added; new posts always have a snapshot.
 */
export async function getPostAnswer(postId: string): Promise<string | undefined> {
  const savedAnswer = await redis.get(`${POST_ANSWER_KEY_PREFIX}${postId}`);
  if (savedAnswer) return savedAnswer;
  return getDailyAnswer(await getPostDate(postId));
}

/**
 * Return the pinned parent comment for this game's score replies. The game
 * post ID is the lookup key because every puzzle has a separate score thread.
 */
export async function getScoreRootCommentId(postId: string): Promise<string | undefined> {
  return redis.get(`${ROOT_COMMENT_KEY_PREFIX}${postId}`);
}

/**
 * Delete only this player's state for the selected post.
 * The share marker is removed too, allowing a moderator who resets a demo to
 * replay and share another result. Existing Reddit comments are not deleted.
 */
export async function resetPlayerProgress(postId: string, userId: string): Promise<void> {
  await Promise.all([
    redis.del(`${GAME_STATE_KEY_PREFIX}${postId}:${userId}`),
    redis.del(`daily-word:score-shared:${postId}:${userId}`),
  ]);
}
