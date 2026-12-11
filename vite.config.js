import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // доступ из локальной сети (коллеги заходят по IP этого компьютера)
    host: true,
    // все запросы /api уходят на Express-сервер (порт 3001)
    proxy: {
      '/api': 'http://localhost:3001',
    },
    watch: {
      // временные файлы синхронизатора/git роняют watcher на Windows (EBUSY)
      ignored: ['**/.*.tmpdir/**', '**/.git/**', '**/dist/**'],
    },
  },
});