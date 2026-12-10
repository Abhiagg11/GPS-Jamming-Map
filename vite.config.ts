import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api/interference': {
        target: 'https://api.gpsinterference.com/v1/interference/latest',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/interference/, ''),
      },
    },
  },
});
