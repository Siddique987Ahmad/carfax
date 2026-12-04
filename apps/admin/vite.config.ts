import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

/** The repo root: the admin app reads the same .env as everything else (VITE_* only reach the browser). */
const envDir = fileURLToPath(new URL('../..', import.meta.url));

export default defineConfig(({ command, mode }) => {
  // Fail the build, not the browser, when the API's address is missing (admin/01).
  const env = { ...loadEnv(mode, envDir, 'VITE_'), ...process.env };
  if (command === 'build' && !env.VITE_API_URL)
    throw new Error('VITE_API_URL is not set: the admin app needs the API address at build time');
  return {
    plugins: [react(), tailwindcss()],
    envDir,
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    server: { port: 5173, strictPort: true },
    preview: { port: 4173 },
  };
});
