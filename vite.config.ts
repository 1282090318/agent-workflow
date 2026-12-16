import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  root: 'apps/web',
  plugins: [react()],
  server: { host: '127.0.0.1' },
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    rollupOptions: {
      output: { manualChunks: { flow: ['@xyflow/react'], markdown: ['react-markdown', 'remark-gfm'] } },
    },
  },
});
