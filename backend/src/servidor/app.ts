/** Aplicação Express (sem abrir porta: usada pelo servidor e pelos testes). */
import cors from 'cors';
import express, { type Request } from 'express';
import { getPrisma } from '../db/client';
import { horaLocal } from '../lib/time';
import { AMBIENTE } from './ambiente';
import { tratadorErros } from './http';
import { criarPaginas } from './paginas';
import { criarRotas } from './rotas';

/** Em desenvolvimento, aceita o Vite em localhost ou na rede local, em qualquer porta. Em produção, só CORS_ORIGINS. */
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2})(:\d+)?$/;
export const origemPermitida = (o: string) => AMBIENTE.corsOrigens.includes(o.replace(/\/$/, '')) || (!AMBIENTE.producao && LOCAL.test(o));

export function criarApp() {
  const app = express();
  app.disable('x-powered-by');
  if (AMBIENTE.producao) app.set('trust proxy', 1); // proxy do Render: req.ip real
  app.use((_req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
    if (AMBIENTE.producao) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });

  // Uma linha por requisição no terminal (só método, caminho, status e tempo: sem corpo, busca ou token).
  // A consulta automática de situação (a cada poucos segundos) só aparece quando falha.
  app.use((req, res, next) => {
    const t0 = Date.now();
    // O endereço /w/<token> dá acesso à mensagem: o token não vai para o terminal.
    const caminho = req.originalUrl.split('?')[0].replace(/^\/w\/[^/]+/, '/w/…');
    if (caminho === '/health' || req.method === 'OPTIONS' || process.env.DIONE_BANCO_LOCAL === '1') return next();
    res.on('finish', () => (res.statusCode >= 400 || caminho !== '/api/operacao/status') && console[res.statusCode >= 500 ? 'error' : 'log'](`[api] [${horaLocal()}] ${req.method} ${caminho} ${res.statusCode} ${Date.now() - t0}ms`));
    next();
  });

  // Vida (não consulta o banco) e prontidão (consulta).
  app.get('/health', (_req, res) => void res.json({ ok: true, versao: AMBIENTE.versao }));
  app.get('/ready', async (_req, res) => {
    try {
      await getPrisma().$queryRaw`SELECT 1`;
      res.json({ ok: true, banco: true });
    } catch {
      res.status(503).json({ ok: false, banco: false });
    }
  });

  // Autenticação por cabeçalho Bearer (sem cookies): credentials desligado.
  app.use(cors({ origin: (o, cb) => cb(null, !o || origemPermitida(o)), maxAge: 600 }));
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        // A assinatura da Meta é calculada sobre o corpo original.
        if ((req as Request).originalUrl?.startsWith('/api/webhooks/')) (req as Request & { corpoBruto?: Buffer }).corpoBruto = Buffer.from(buf);
      },
    }),
  );
  app.use('/api', criarRotas());
  app.use(criarPaginas());
  app.use((_req, res) => void res.status(404).json({ erro: 'Rota não encontrada.', codigo: 'NAO_ENCONTRADO' }));
  app.use(tratadorErros);
  return app;
}
