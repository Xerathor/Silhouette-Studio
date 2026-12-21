import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'copy-help-manual',
      closeBundle() {
        const srcDir = path.resolve(process.cwd(), 'help-manual');
        const destDir = path.resolve(process.cwd(), 'dist', 'help-manual');
        if (fs.existsSync(srcDir)) {
          fs.mkdirSync(destDir, { recursive: true });
          for (const entry of fs.readdirSync(srcDir)) {
            const fullSrc = path.join(srcDir, entry);
            if (fs.statSync(fullSrc).isFile()) {
              fs.copyFileSync(fullSrc, path.join(destDir, entry));
            }
          }
        }
      },
    },
  ],
  build: {
    chunkSizeWarningLimit: 1500,
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
