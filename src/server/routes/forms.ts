import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { createDailyPost } from '../core/post';
import { getUtcDate } from '../config/words';

export const forms = new Hono();

/** Keep incoming form data unknown until each field has been checked. */
type CreateDailyWordForm = { word?: unknown };

/**
 * Form submit endpoint for the moderator-only custom puzzle action. The server
 * validates the answer and creates a new game post without changing today's
 * scheduled post or word configuration.
 */
forms.post('/create-daily-word', async (c) => {
  // Devvit sends form values as JSON. Normalize harmless casing/spacing before
  // validation, then pass only the validated word into post creation.
  const values = await c.req.json<CreateDailyWordForm>();
  const word = typeof values.word === 'string' ? values.word.trim().toLowerCase() : '';
  if (!/^[a-z]{5}$/.test(word)) {
    return c.json<UiResponse>({ showToast: 'Enter exactly five English letters.' }, 400);
  }

  try {
    // forceNew preserves the scheduled daily post and creates a demo alongside it.
    const post = await createDailyPost(getUtcDate(), { answer: word, forceNew: true });
    return c.json<UiResponse>({
      navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
    });
  } catch (error) {
    console.error('Custom Daily Word form failed:', error);
    return c.json<UiResponse>({ showToast: 'Could not create the custom Daily Word post.' }, 400);
  }
});
