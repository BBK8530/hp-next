import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5178, open: false },
  build: { outDir: 'dist', target: 'es2022' },
  test: {
    environment: 'node',
    include: ['packages/**/*.test.ts', 'tests/**/*.test.ts'],
  },
} as any);
