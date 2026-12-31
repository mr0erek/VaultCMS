import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  build: { license: { fileName:'licenses.txt' } },
  // Only the API may serve this build, even in development.
  appType: 'custom',
});
