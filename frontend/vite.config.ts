import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/** Mostra no terminal, ao rodar `npm run dev`, de onde vêm os dados da tela. */
const avisoModo = (): Plugin => ({
  name: 'aviso-modo',
  apply: 'serve',
  configureServer(s) {
    const env = loadEnv(s.config.mode, import.meta.dirname, 'VITE_');
    const demo = (env.VITE_DEMO_MODE ?? 'false').toLowerCase() === 'true';
    s.httpServer?.once('listening', () =>
      console.log(demo ? '\n  MODO DEMONSTRAÇÃO: dados fictícios, não fala com o backend (VITE_DEMO_MODE=true)\n' : `\n  MODO REAL: usando o backend em ${env.VITE_API_URL ?? 'http://localhost:3000'}\n`),
    );
  },
});

export default defineConfig({
  // GitHub Pages publica em /<repositório>/: informe VITE_BASE=/Leads/ no build. Na raiz (local, domínio próprio), "/".
  base: process.env.VITE_BASE || '/',
  plugins: [react(), tailwindcss(), avisoModo()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  server: { port: 5173, strictPort: true, host: true },
  preview: { port: 5173 },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: (id: string) => {
          if (id.includes('recharts') || id.includes('d3-') || id.includes('victory-vendor')) return 'graficos';
          if (id.includes('node_modules')) return 'vendor';
          return undefined;
        },
      },
    },
  },
  test: { environment: 'jsdom' },
});
