import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api/interference': {
        target: 'https://api.gpsinterference.com/v1/interference',
        changeOrigin: true,
        rewrite: (path) => {
          const url = new URL(path, 'http://localhost');
          const date = url.searchParams.get('date');
          return date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? `/${date}` : '/latest';
        },
      },
    },
  },
});
