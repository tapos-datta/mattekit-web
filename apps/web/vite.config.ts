import { defineConfig } from 'vite';

export default defineConfig({
  // Relative paths work below the GitHub Pages subpath and at the root of a custom domain.
  base: './',
  server: {
    host: '127.0.0.1',
  },
});
