import { MAX_GUESSES, WORD_LENGTH, type GuessEvaluation, type LetterMark } from '../shared/word-game';
import { journeys } from './journeys';

/**
 * Expanded game controller and view model.
 *
 * The browser renders the board and gathers input, but it is not trusted to
 * decide the answer or validate a guess. Those decisions live in the server.
 * This file asks the server for the current player state, submits guesses,
 * then renders the server's response. Temporary letters stay in this module
 * until Enter is pressed; saved rows come back from the server on reload.
 */
/** The complete response returned by GET /api/puzzle. */
type Puzzle = { date: string; wordLength: number; maxGuesses: number; game: SavedGame };
/** Per-player state returned by the server. It never contains the answer. */
type SavedGame = { rows: GuessEvaluation[]; finished: boolean; won: boolean; started: boolean };
/** Shape expected from one successful guess submission. */
type GuessReply = GuessEvaluation;

/** QWERTY layout, split into the three rows shown beneath the board. */
const keyboardRows = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];

// Keep stable references to the HTML elements that this controller updates.
// The page structure is in game.html; the visual rules are in game.css.
const boardElement = document.querySelector<HTMLDivElement>('#board');
const keyboardElement = document.querySelector<HTMLDivElement>('#keyboard');
const gameAreaElement = document.querySelector<HTMLElement>('.game-area');
const messageElement = document.querySelector<HTMLParagraphElement>('#message');
const dateElement = document.querySelector<HTMLParagraphElement>('#puzzle-date');
const endActions = document.querySelector<HTMLDivElement>('#end-actions');
const shareButton = document.querySelector<HTMLButtonElement>('#share-button');
const copyButton = document.querySelector<HTMLButtonElement>('#copy-button');
const helpDialog = document.querySelector<HTMLDialogElement>('#help-dialog');
const statsDialog = document.querySelector<HTMLDialogElement>('#stats-dialog');
const statsCopy = document.querySelector<HTMLParagraphElement>('#stats-copy');

let puzzle: Puzzle;
let game: SavedGame = { rows: [], finished: false, won: false, started: false };
let currentGuess = '';
let submitting = false;

/**
 * Narrow arbitrary JSON objects without unchecked casts. Responses from fetch
 * start as unknown, so each field must be checked before the UI uses it.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Validate persisted state before it can control the board or buttons. */
function isSavedGame(value: unknown): value is SavedGame {
  if (!isRecord(value)) return false;
  return (
    Array.isArray(value.rows) &&
    value.rows.every(isGuessEvaluation) &&
    typeof value.finished === 'boolean' &&
    typeof value.won === 'boolean' &&
    typeof value.started === 'boolean'
  );
}

/** Check the puzzle response shape before assigning it to the game's state. */
function isPuzzle(value: unknown): value is Puzzle {
  if (!isRecord(value)) return false;
  const candidate = value;
  return (
    typeof candidate.date === 'string' &&
    candidate.wordLength === WORD_LENGTH &&
    candidate.maxGuesses === MAX_GUESSES &&
    isSavedGame(candidate.game)
  );
}

/** Check feedback rows before trusting a response or restoring saved history. */
function isGuessEvaluation(value: unknown): value is GuessReply {
  if (!isRecord(value)) return false;
  const candidate = value;
  return (
    typeof candidate.guess === 'string' &&
    /^[a-z]{5}$/.test(candidate.guess) &&
    Array.isArray(candidate.marks) &&
    candidate.marks.length === WORD_LENGTH &&
    candidate.marks.every((mark: unknown) => mark === 'correct' || mark === 'present' || mark === 'absent') &&
    typeof candidate.solved === 'boolean'
  );
}

async function readJson(response: Response): Promise<unknown> {
  // Some server or platform errors are plain text rather than JSON. Reading
  // text first lets the UI show a useful status instead of a JSON parse error.
  const body = await response.text();
  try {
    return JSON.parse(body);
  } catch {
    return {
      error: response.ok
        ? 'The game service returned an invalid response.'
        : `The game service returned an unexpected response (${response.status}).`,
    };
  }
}

async function requestPuzzle(): Promise<Puzzle> {
  // Devvit adds the current post and user context to this server request.
  const response = await fetch('/api/puzzle');
  const result = await readJson(response);
  if (!response.ok) throw new Error(readError(result, 'Could not load today’s puzzle.'));
  if (!isPuzzle(result)) throw new Error('The puzzle service returned an invalid response.');
  return result;
}

/** Use a server message when available, with a local fallback for bad responses. */
function readError(value: unknown, fallback: string): string {
  if (typeof value === 'object' && value !== null && 'error' in value) {
    const { error } = value;
    if (typeof error === 'string') return error;
  }
  return fallback;
}

/**
 * Rebuild the six-by-five board from current state.
 *
 * Keeping the renderer as a pure projection makes refresh and restore simple:
 * accepted rows come from game.rows, while only the active row uses the local
 * currentGuess. The answer itself is never present in browser state.
 */
function renderBoard(): void {
  if (!boardElement) return;
  boardElement.replaceChildren();
  for (let rowIndex = 0; rowIndex < MAX_GUESSES; rowIndex += 1) {
    const row = game.rows[rowIndex];
    const isActive = !game.finished && game.started && rowIndex === game.rows.length;
    const letters = row?.guess ?? (isActive ? currentGuess : '');
    for (let column = 0; column < WORD_LENGTH; column += 1) {
      const tile = document.createElement('div');
      const letter = letters[column] ?? '';
      tile.className = 'tile';
      // The ARIA grid roles expose the visual board as a two-dimensional grid.
      tile.setAttribute('role', 'gridcell');
      tile.textContent = letter.toUpperCase();
      if (row) {
        tile.classList.add('revealed', row.marks[column] ?? 'absent');
      } else if (letter) {
        tile.classList.add('filled');
      }
      boardElement.append(tile);
    }
  }
  renderKeyboard();
}

/**
 * Render touch keys and restore their hint colors from accepted guesses.
 * Like the board, the keyboard is a projection of game.rows, not separate state.
 */
function renderKeyboard(): void {
  if (!keyboardElement) return;
  keyboardElement.replaceChildren();
  const bestMark = new Map<string, LetterMark>();
  // A letter can appear in several guesses. Keep its strongest known hint so
  // the keyboard does not downgrade green to yellow or yellow to gray.
  for (const row of game.rows) {
    row.guess.split('').forEach((letter, index) => {
      const mark = row.marks[index];
      if (!mark) return;
      const current = bestMark.get(letter);
      if (mark === 'correct' || (mark === 'present' && current !== 'correct') || !current) {
        bestMark.set(letter, mark);
      }
    });
  }

  keyboardRows.forEach((letters, rowIndex) => {
    const row = document.createElement('div');
    row.className = 'key-row';
    if (rowIndex === 2) row.classList.add('key-row-last');
    if (rowIndex === 2) addKey(row, 'ENTER', true);
    for (const letter of letters) addKey(row, letter, false, bestMark.get(letter.toLowerCase()));
    if (rowIndex === 2) addKey(row, '⌫', true);
    keyboardElement.append(row);
  });
}

function addKey(
  parent: HTMLDivElement,
  key: string,
  wide: boolean,
  mark: LetterMark | undefined = undefined
): void {
  // On-screen keys and the physical keyboard both call handleKey(), so the
  // game rules stay in one place regardless of input device.
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `key${wide ? ' key-wide' : ''}${mark ? ` ${mark}` : ''}`;
  button.textContent = key;
  button.setAttribute('aria-label', key === '⌫' ? 'Delete letter' : key);
  button.disabled = game.finished || !game.started || submitting;
  button.addEventListener('click', () => handleKey(key));
  parent.append(button);
}

/** Update the single live-region message used for errors and game feedback. */
function setMessage(message: string, isError = false): void {
  if (!messageElement) return;
  messageElement.textContent = message;
  messageElement.classList.toggle('error', isError);
}

/** Keep completion buttons, compact layout, and stats synchronized with state. */
function updateActions(): void {
  if (!endActions) return;
  endActions.hidden = !game.finished;
  gameAreaElement?.classList.toggle('game-finished', game.finished);
  // The stats dialog is a view of the same state, not a second source of truth.
  if (statsCopy) {
    statsCopy.textContent = game.finished
      ? game.won
        ? `Solved in ${game.rows.length} ${game.rows.length === 1 ? 'guess' : 'guesses'}.`
        : `The word was not solved in six guesses.`
      : `${game.rows.length} of 6 guesses submitted.`;
  }
}

/** Shared input handler for touch buttons and physical keyboard keys. */
function handleKey(key: string): void {
  // Guard all input paths here. Disabled buttons help visually, while these
  // checks also protect keyboard input during requests and after completion.
  if (game.finished || !game.started || submitting) return;
  if (key === 'ENTER') {
    void submitGuess();
  } else if (key === '⌫' || key === 'BACKSPACE') {
    currentGuess = currentGuess.slice(0, -1);
    setMessage('');
    renderBoard();
  } else if (/^[a-z]$/i.test(key) && currentGuess.length < WORD_LENGTH) {
    currentGuess += key.toLowerCase();
    setMessage('');
    renderBoard();
  }
}

/** Submit a local draft and replace it with server-confirmed feedback. */
async function submitGuess(): Promise<void> {
  if (currentGuess.length !== WORD_LENGTH) {
    setMessage('Not enough letters', true);
    return;
  }

  // Lock input while the authoritative server scores and saves this attempt.
  submitting = true;
  renderKeyboard();
  try {
    // The API checks valid words, scores duplicates, and stores this attempt.
    const response = await fetch('/api/guess', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ guess: currentGuess }),
    });
    const result = await readJson(response);
    if (!response.ok) {
      setMessage(readError(result, 'Could not check that guess.'), true);
      return;
    }
    if (!isGuessEvaluation(result)) throw new Error('The guess service returned an invalid response.');

    game.rows.push(result);
    game.started = true;
    currentGuess = '';
    // The API has accepted this guess, so it now counts as one interaction and
    // advances Journey progress. Invalid guesses never reach this call.
    journeys.guessCommitted(game.rows.length);
    game.won = result.solved;
    game.finished = result.solved || game.rows.length === MAX_GUESSES;
    renderBoard();
    updateActions();

    if (game.finished) {
      // A loss also completes the Journey. The win flag in the event records
      // the outcome separately from whether the player reached a terminal state.
      journeys.finish(game.won, game.rows.length);
      setMessage(game.won ? 'Excellent!' : 'The word was not solved today.');
    } else {
      setMessage('');
    }
  } catch (error) {
    setMessage(error instanceof Error ? error.message : 'Could not check that guess.', true);
  } finally {
    submitting = false;
    renderKeyboard();
  }
}

function buildShareGrid(): string {
  // Only the tile colors are shared. The word and letter positions are omitted.
  const emoji: Record<LetterMark, string> = { correct: '🟩', present: '🟨', absent: '⬛' };
  return game.rows.map((row) => row.marks.map((mark) => emoji[mark]).join('')).join('\n');
}

/** Copy a spoiler-free color grid for the player to paste elsewhere. */
async function copyResult(): Promise<void> {
  const result = `Wordle ${puzzle.date}: ${game.won ? game.rows.length : 'X'}/${MAX_GUESSES}\n\n${buildShareGrid()}`;
  try {
    // Clipboard access can be unavailable in embedded webviews, so keep a
    // visible fallback message instead of assuming the browser permission.
    await navigator.clipboard.writeText(result);
    setMessage('Result copied. Paste it anywhere to share.');
  } catch {
    setMessage('Could not access the clipboard.');
  }
}

/** Ask the server to publish one user-authored score reply after consent. */
async function shareScore(): Promise<void> {
  if (!game.finished || !shareButton) return;
  shareButton.disabled = true;
  try {
    // This call only follows the player's explicit Share score click.
    // Server validation checks this summary against the saved game before it
    // creates a user-authored reply under the pinned score comment.
    const response = await fetch('/api/share-score', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ date: puzzle.date, guesses: game.rows.length, won: game.won }),
    });
    const result: unknown = await readJson(response);
    if (!response.ok) throw new Error(readError(result, 'Could not share this score.'));
    setMessage('Score shared as a reply to the pinned comment.');
    shareButton.textContent = 'Score shared';
  } catch (error) {
    setMessage(error instanceof Error ? error.message : 'Could not share this score.', true);
    shareButton.disabled = false;
  }
}

/** Attach DOM events after both page elements and puzzle state are available. */
function bindControls(): void {
  // Bind each button once after the puzzle has loaded. The optional chaining
  // keeps a missing nonessential control from crashing the whole game.
  shareButton?.addEventListener('click', () => void shareScore());
  copyButton?.addEventListener('click', () => void copyResult());
  document.querySelector('#help-button')?.addEventListener('click', () => {
    // Opening instructions is useful interaction context, but it does not
    // count as game progress.
    journeys.helpOpened();
    helpDialog?.showModal();
  });
  document.querySelector('#stats-button')?.addEventListener('click', () => statsDialog?.showModal());
  window.addEventListener('keydown', (event) => {
    // Do not steal browser shortcuts such as Cmd+C or Ctrl+R from the player.
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (/^[a-z]$/i.test(event.key) || event.key === 'Backspace' || event.key === 'Enter') {
      event.preventDefault();
      handleKey(event.key.toUpperCase() === 'BACKSPACE' ? 'BACKSPACE' : event.key.toUpperCase());
    }
  });
}

async function startGame(): Promise<void> {
  try {
    // Starting from this one entry point ensures the UI never becomes playable
    // until the server has restored the correct puzzle and this user's rows.
    puzzle = await requestPuzzle();
    if (dateElement) dateElement.textContent = `DAILY WORD · ${puzzle.date}`;
    game = puzzle.game;
    // Opening expanded mode follows the player's explicit splash-screen start.
    // Make the keyboard ready immediately; there is no second in-game start.
    game.started = !game.finished;
    if (game.finished) {
      setMessage(game.won ? 'You solved today’s word.' : 'Today’s puzzle is complete.');
    }
    bindControls();
    renderBoard();
    updateActions();
    // App.Ready reports that the view loaded. Start gameplay telemetry only if
    // this puzzle is unfinished, so a completed return visit is not left open.
    journeys.appReady();
    if (!game.finished) journeys.start();
  } catch (error) {
    setMessage(error instanceof Error ? error.message : 'Could not load today’s puzzle.', true);
  }
}

void startGame();
