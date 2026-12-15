import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths work at the domain root and in local previews.
  base: './',
  server: {
    host: '127.0.0.1',
  },
});
