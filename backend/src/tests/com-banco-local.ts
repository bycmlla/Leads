/**
 * Executa um comando com um PostgreSQL local DESCARTÁVEL (binários do pacote embedded-postgres, sem Docker):
 *   tsx src/tests/com-banco-local.ts <comando> [args…]
 *
 * Cria o banco em uma pasta temporária, aplica as migrations reais e apaga tudo ao final.
 * O banco de produção (.env) nunca é usado: DATABASE_URL é sobrescrita e o comando recebe travas desligadas.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

const RAIZ = path.resolve(__dirname, '..', '..');

const portaLivre = () =>
  new Promise<number>((ok, falha) => {
    const s = net.createServer().once('error', falha);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => ok(port));
    });
  });

function rodar(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((ok) => {
    // CLIs locais executados direto pelo Node (sem shell).
    const cli: Record<string, string> = { tsx: 'node_modules/tsx/dist/cli.mjs', prisma: 'node_modules/prisma/build/index.js' };
    const p = spawn(process.execPath, [path.join(RAIZ, cli[args[0]] ?? args[0]), ...args.slice(1)], { cwd: RAIZ, env, stdio: 'inherit' });
    for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => p.kill(s));
    p.on('exit', (c) => ok(c ?? 1));
  });
}

async function main() {
  const comando = process.argv.slice(2);
  if (!comando.length) throw new Error('Informe o comando a executar.');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'dione-teste-'));
  const porta = await portaLivre();
  const pg = new EmbeddedPostgres({
    databaseDir: path.join(base, 'pg'),
    user: 'teste',
    password: 'teste',
    port: porta,
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => undefined,
    onError: () => undefined,
  });
  let codigo = 1;
  try {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase('dione_teste');
    const env: NodeJS.ProcessEnv = {};
    // Remove qualquer variação de nome: no Windows as variáveis não diferenciam maiúsculas.
    for (const [k, v] of Object.entries(process.env)) if (!/^(database_url|link|login|senha|portal_url|whatsapp_teste_numero|resend_api_key|cloudinary_.*)$/i.test(k)) env[k] = v;
    const url = `postgresql://teste:teste@127.0.0.1:${porta}/dione_teste`;
    Object.assign(env, {
      DATABASE_URL: url,
      ...(process.platform === 'win32' ? {} : { database_url: url }),
      DIONE_BANCO_LOCAL: '1',
      STORAGE_DIR: path.join(base, 'storage'),
      PORTAL_ACOES_REAIS: 'false',
      WHATSAPP_ENVIO_REAL: 'false',
      // Sem janela mesmo que o .env peça: fechar a janela do teste derrubaria o teste.
      PLAYWRIGHT_HEADLESS: 'true',
      WHATSAPP_APP_SECRET: 'segredo-de-teste',
      WHATSAPP_VERIFY_TOKEN: 'token-de-teste',
      // Número fictício: os testes nunca falam com um WhatsApp de verdade, nem com o de teste.
      WHATSAPP_TESTE_NUMERO: '+5571900001234',
      // Vazias: o .env não é aplicado por cima e nenhum teste alcança o portal, o Resend ou o Cloudinary reais.
      RESEND_API_KEY: '',
      EMAIL_REMETENTE: '',
      ALERTA_EMAILS: '',
      PAINEL_URL: '',
      CLOUDINARY_CLOUD_NAME: '',
      CLOUDINARY_API_KEY: '',
      CLOUDINARY_API_SECRET: '',
      link: '',
      login: '',
      senha: '',
    });
    codigo = await rodar(['prisma', 'migrate', 'deploy'], env);
    if (codigo === 0) codigo = await rodar(comando, env);
  } finally {
    await pg.stop().catch(() => undefined);
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  process.exit(codigo);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
