import { requestExpandedMode } from '@devvit/web/client';

// The inline card stays small and fast. The full game is a separate entry in
// devvit.json, and Devvit owns the transition between these two views.
const startButton = document.querySelector<HTMLButtonElement>('#start-button');

// Expand only after the player's deliberate click. Passing the original event
// lets Devvit associate the navigation with the user gesture.
startButton?.addEventListener('click', (event) => {
  requestExpandedMode(event, 'game');
});
