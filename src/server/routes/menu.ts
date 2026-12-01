import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import {
  createDailyPost,
  getPostAnswer,
  getPostDate,
  getScoreRootCommentId,
  resetPlayerProgress,
} from '../core/post';
import { getUtcDate } from '../config/words';

export const menu = new Hono();

/**
 * Open today's canonical puzzle from the moderator subreddit menu.
 * createDailyPost() is idempotent, so this opens the existing daily post when
 * the scheduler or install trigger already created it.
 */
menu.post('/post-create', async (c) => {
  try {
    const post = await createDailyPost();
    return c.json<UiResponse>({
      navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
    });
  } catch (error) {
    console.error('Open daily post menu action failed:', error);
    return c.json<UiResponse>({ showToast: 'Could not open today’s Daily Word post.' }, 400);
  }
});

/**
 * Ask Devvit to display the registered form. The actual submission is handled
 * by routes/forms.ts; keeping display and processing separate follows Devvit's
 * menu-to-form lifecycle.
 */
menu.post('/create-post-form', async (c) => {
  return c.json<UiResponse>({
    showForm: {
      name: 'createDailyWord',
      form: {
        title: 'Create a Daily Word puzzle',
        description: 'This creates an extra puzzle and score thread, even if today already has a post.',
        acceptLabel: 'Create puzzle',
        fields: [
          {
            type: 'string',
            name: 'word',
            label: 'Target five-letter word',
            placeholder: 'CRANE',
            helpText: 'Enter exactly five English letters. The game will store the word on the server.',
            required: true,
          },
        ],
      },
    },
  });
});

/**
 * Reset only the requesting moderator's saved run on today's app game post.
 * devvit.json limits this menu item to moderators and app posts; server checks
 * below still validate the post, current date, and user context.
 */
menu.post('/reset-progress', async (c) => {
  const postId = context.postId;
  const userId = context.userId;
  if (!postId || !userId) {
    return c.json<UiResponse>({ showToast: 'Open a Daily Word post while signed in to reset progress.' }, 400);
  }

  // Requiring the app's recorded score root distinguishes a game post from an
  // unrelated subreddit post that happens to share today's date.
  const [answer, date, scoreRootId] = await Promise.all([
    getPostAnswer(postId),
    getPostDate(postId),
    getScoreRootCommentId(postId),
  ]);
  if (!answer || !scoreRootId) {
    return c.json<UiResponse>({ showToast: 'This menu action only works on a Daily Word game post.' }, 400);
  }
  if (date !== getUtcDate()) {
    return c.json<UiResponse>({ showToast: 'This reset action only clears today’s puzzle.' }, 400);
  }

  await resetPlayerProgress(postId, userId);
  return c.json<UiResponse>({ showToast: 'Your progress for today has been reset. Reopen the game to play again.' });
});
