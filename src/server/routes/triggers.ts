import { Hono } from 'hono';
import { createDailyPost } from '../core/post';

export const triggers = new Hono();

/**
 * Scheduler target configured by the daily-word-post task in devvit.json.
 * The trigger has no request body: date and answer selection come from the
 * server's UTC clock and the bundled daily-words.json schedule.
 */
triggers.post('/daily-post', async (c) => {
  try {
    const post = await createDailyPost();
    return c.json({ status: 'success', postId: post.id });
  } catch (error) {
    console.error('Daily post creation failed:', error);
    return c.json({ status: 'error', message: 'Daily post creation failed.' }, 500);
  }
});

/**
 * App-install target so the subreddit gets a playable puzzle immediately.
 * It uses the same idempotent creator as the scheduler, preventing install and
 * schedule runs on the same day from making duplicate canonical puzzles.
 */
triggers.post('/on-app-install', async (c) => {
  try {
    const post = await createDailyPost();
    return c.json({ status: 'success', postId: post.id });
  } catch (error) {
    console.error('Initial daily post creation failed:', error);
    return c.json({ status: 'error', message: 'Initial post creation failed.' }, 500);
  }
});
