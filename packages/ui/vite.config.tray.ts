import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  define: {
    __APP_TARGET__: JSON.stringify('tray-win'),
  },
  build: {
    outDir: 'dist-tray',
    emptyOutDir: true,
    target: 'es2022',
  },
});
