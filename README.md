# Daily Word

A daily five-letter word game built as a Devvit Web app. Players get six guesses, receive Wordle-style tile feedback, and can choose to share a spoiler-free score as a reply to the pinned root comment on that puzzle's score post.

The project is structured for a live code walkthrough: game rules, rendering, Devvit Journeys, word configuration, Reddit operations, and scheduled work each have a clear home.

## Educational use

This project is for educational purposes only and is provided to help attendees learn how to build Devvit apps. We do not encourage copying games or other creative works unless you own the relevant rights or have permission from the rights holder. Use these examples to create original projects and respect applicable intellectual property rights, trademarks, and licenses.

## Features

- Six attempts per daily puzzle with standard duplicate-letter scoring.
- Server-side answer evaluation. The browser receives only the color marks for each guess.
- Responsive inline launch card and expanded game view.
- Per-player progress stored in Redis and restored across devices.
- Date-keyed answer schedule in [`src/server/config/daily-words.json`](src/server/config/daily-words.json).
- Daily post creation at 09:00 UTC through the Devvit scheduler.
- One score aggregation post per puzzle, with a distinguished and stickied root comment for score replies.
- Moderator tools to reset personal progress for today's puzzle or create an extra puzzle with a custom answer.
- Score sharing happens only after the player presses **Share score**. Replies are created under the pinned root comment.
- Devvit Journeys instrumentation in a dedicated client adapter and server router.

## Project map

```text
src/
  client/
    game.ts                 Game state, API calls, keyboard and screen rendering
    journeys.ts             All client-side Devvit Journeys event calls
    game.html / game.css    Expanded game view
    splash.html / splash.ts Inline launch view
  server/
    config/
      daily-words.json      Editable UTC date-to-answer map
      words.ts              Date normalization and answer validation
    core/post.ts            Game and score post creation, pin rotation, and Redis keys
    game/allowed-words.ts   Accepted guess dictionary
    routes/
      api.ts                Puzzle, guess, and explicit score-share endpoints
      journeys.ts           Hono endpoints that forward events to Devvit
      menu.ts               Moderator post and debug actions
      forms.ts              Moderator custom-word puzzle form
      triggers.ts           Install and scheduled post handlers
    index.ts                Hono server and route registration
  shared/word-game.ts       Word length, attempt count, and duplicate-letter rules
```

## Repository configuration

The repository uses a few small configuration files to connect the source code to Devvit's build and runtime:

- `devvit.json` declares the inline and expanded HTML entries, compiled server location, Reddit permissions, moderator menus, form callback, install trigger, and daily scheduler. It must remain valid JSON, so the explanations for its fields live here instead of in inline comments.
- `vite.config.ts` enables the Devvit Vite plugin. It builds the web entry points and server bundle into the directories named in `devvit.json`.
- `tsconfig.json` is the project-reference root. The files in `tools/` apply shared strict TypeScript rules while giving browser, server, shared, and Vite code the right runtime types.
- `eslint.config.js` applies separate browser and Node environments, helping catch code that accidentally uses an API from the wrong runtime.
- `package.json` lists the Devvit, Vite, Hono, TypeScript, and lint commands used during development. The scripts table below explains the commands people are most likely to run.
- `src/server/config/daily-words.json` is data rather than TypeScript, so it cannot contain comments. The date format, word format, and update process are explained in [Daily answer schedule](#daily-answer-schedule).

## Daily answer schedule

Edit `src/server/config/daily-words.json` and add one entry for each UTC calendar day:

```json
{
  "2026-12-01": "flame",
  "2026-12-02": "spice"
}
```

Dates must use `YYYY-MM-DD`; answers must be five lowercase English letters. The schedule is bundled with the app, so edits require a new app upload. A scheduled run with no answer for that day fails without creating a post. The provided sample entries start on 2026-11-30; maintain this file ahead of the scheduler date.

Accepted guesses are kept separately from answers. `src/server/game/webster-5-letter.json` supplies 8,506 lowercase five-letter entries from the Webster's Second International `web2` list, and `src/server/game/allowed-words.ts` adds common modern and inflected forms. See `src/server/game/DICTIONARY-SOURCE.md` for provenance and limitations. Add missing common guesses to `commonAdditions`; configured daily answers are accepted even if they are not in the guess list.

## Daily posts and score thread

`devvit.json` registers `daily-word-post` for `0 9 * * *` (09:00 UTC) and directs it to `/internal/triggers/daily-post`. The install trigger also creates the current day's post so a new installation is immediately playable. Redis records the game post, its puzzle date, a snapshot of its answer, its score post, and the pinned score-root comment id. Repeated trigger delivery for the same date reuses the existing game and score posts, and later edits to the JSON schedule do not change an already-created puzzle.

Moderators can open today's scheduled post from the subreddit menu. A second moderator menu action opens a form for a custom five-letter answer and creates an additional game post and score post, even when today's scheduled post already exists. Custom demo answers are saved against that game post and do not change the JSON schedule.

Every newly created game post gets a separate score aggregation post. Its top-level score comment is distinguished and stickied, and **Share score** submits a single summary reply under that comment using the player's account. The newest Daily Word score post occupies the app's sticky slot; when a new puzzle is created, the app unpins its previous score post so the subreddit sticky limit is respected. It does not post automatically, and score replies do not include the answer or individual guesses. **Copy result** copies the color grid for pasting elsewhere.

Score sharing uses Devvit User Actions with only the `SUBMIT_COMMENT` scope enabled in `devvit.json`. The player must press **Share score** explicitly. Upload a new app version after changing this permission; user actions are subject to Devvit's approval requirements during playtesting and publishing.

The post menu also has a moderator-only **Debug: reset my progress** action. Run it on today's game post to clear your own saved attempts and share marker, then reopen the game to try it again. It does not reset other players' games or remove comments already shared.

The sharing endpoint validates the post date and checks the score against the player's server-side completed game. This is a casual community result, not a competitive leaderboard.

## Devvit Journeys

Journeys are intentionally isolated so the event map can be reviewed independently from the game UI. Think of `App.Ready` as the app's load signal, and a Journey as one player's active experience with the puzzle:

1. The app sends `App.Ready` after the puzzle and controls load.
2. `Journey.Start` fires when the player enters expanded mode for an unfinished puzzle; the board is ready for the first guess as soon as it loads.
3. Each accepted guess emits a `Journey.Interaction` and a `Journey.Progress` event.
4. `Journey.End` fires after a win or after the sixth unsuccessful guess. It marks the experience complete and reports a win flag plus a coarse score: guesses used for a win, or zero for an unsuccessful run.

Client event calls are in `src/client/journeys.ts`, with comments explaining event timing, payloads, and privacy choices. The `@devvit/analytics/client/reddit` SDK stores and attaches the Journey ID automatically. `src/server/routes/journeys.ts` validates transport requests and forwards them to Devvit's server telemetry plugin. `src/server/index.ts` mounts that router at `/api/telemetry`, matching the client's default path, and `devvit.json` enables `permissions.journeys`.

The event payloads contain no usernames, guessed words, or other personal data. Reddit requires a separate app allowlist/review before it ingests Journeys events. Until the app is allowlisted, the SDK may return a denied receipt even though the integration is wired correctly.

## Run locally

Use a Node.js version accepted by `package.json` (`>=24`) and install dependencies:

```bash
npm install
npm run dev
```

The app is developed and played in Reddit through `devvit playtest`. Set the target subreddit in `devvit.json` under `dev.subreddit`.

Useful commands:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Build and playtest the app on Reddit |
| `npm run build` | Build the web views and server bundle |
| `npm run type-check` | TypeScript project-reference check |
| `npm run lint` | Lint TypeScript source |
| `npm run deploy` | Type-check, lint, and upload to Devvit |

## Presentation walkthrough

Suggested order for a short code tour:

1. `src/shared/word-game.ts` - the scoring algorithm and duplicate-letter handling.
2. `src/server/config/daily-words.json` - how the word-of-the-day is changed.
3. `src/server/routes/api.ts` - how the answer stays on the server.
4. `src/client/game.ts` - client state, accessibility, keyboard controls, and persistence.
5. `src/client/journeys.ts` plus `src/server/routes/journeys.ts` - lifecycle events and their transport.
6. `src/server/core/post.ts`, `src/server/routes/forms.ts`, and `devvit.json` - scheduled posts, per-puzzle score threads, moderator debugging tools, and the custom-word form.

## License

BSD-3-Clause. See [`LICENSE`](LICENSE).
