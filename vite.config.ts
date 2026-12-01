import { defineConfig } from 'vite';
import { devvit } from '@devvit/start/vite';

// The Devvit plugin builds the named HTML entries and the server bundle using
// the output directories declared in devvit.json.
export default defineConfig({
  plugins: [
    devvit({
      client: {
        build: {
          // This project allows client chunks up to 2 MB before Vite warns.
          // This changes the warning threshold, not a runtime size limit.
          chunkSizeWarningLimit: 2000,
        },
      },
    }),
  ],
});
