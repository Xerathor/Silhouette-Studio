import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'copy-help-manual',
      closeBundle() {
        const srcFile = path.resolve(process.cwd(), 'help-manual', 'index.html');
        const destDir = path.resolve(process.cwd(), 'dist', 'help-manual');
        if (fs.existsSync(srcFile)) {
          fs.mkdirSync(destDir, { recursive: true });
          fs.copyFileSync(srcFile, path.join(destDir, 'index.html'));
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
