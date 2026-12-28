/** Entrada do backend: API + automações no mesmo processo, com encerramento gracioso. */
import 'dotenv/config';
import { gerenciador } from './automacao/manager';
import { disconnectPrisma, getPrisma } from './db/client';
import { safeError } from './lib/redact';
import { AMBIENTE } from './servidor/ambiente';
import { criarApp } from './servidor/app';
import { atualizarModelosPadrao } from './servicos/mensagens';
import { tabelasProntas } from './whatsapp/estado';

const servidor = criarApp().listen(AMBIENTE.porta, AMBIENTE.host, (erro?: Error) => {
  if (erro) {
    console.error(`[servidor] não foi possível abrir a porta ${AMBIENTE.porta}:`, safeError(erro));
    process.exit(1);
  }
  console.log(`[servidor] Dione CRM ${AMBIENTE.versao} em http://localhost:${AMBIENTE.porta} (${AMBIENTE.nome})`);
  console.log(`[servidor] ações reais no portal: ${AMBIENTE.portalAcoesReais ? 'LIBERADAS' : 'bloqueadas'} · envio real de WhatsApp: ${AMBIENTE.whatsappEnvioReal ? 'LIBERADO' : 'bloqueado'}`);
  console.log(`[servidor] navegador do robô: ${AMBIENTE.playwrightHeadless ? 'OCULTO (nenhuma janela abre)' : 'VISÍVEL (PLAYWRIGHT_HEADLESS=false no .env)'}`);
  if (AMBIENTE.producao && !AMBIENTE.corsOrigens.length) console.warn('[servidor] CORS_ORIGINS vazio: o frontend não conseguirá acessar a API.');
  void getPrisma()
    .usuario.count({ where: { papel: 'ADMIN', ativo: true } })
    .then((n) => n || console.warn('[servidor] nenhum administrador cadastrado. Crie com: npm run admin:criar -- --nome "Nome" --email "email"'))
    .catch((e) => console.error('[servidor] banco indisponível:', safeError(e)));
  void tabelasProntas()
    .then((ok) => ok || console.warn('[servidor] o banco ainda não recebeu a atualização desta versão: o WhatsApp por QR Code fica indisponível até rodar "npm run db:migrate". O resto funciona.'))
    .catch(() => undefined);
  void atualizarModelosPadrao(getPrisma()).catch(() => undefined);
  gerenciador.iniciar();
});

let encerrando = false;
async function encerrar(sinal: string) {
  if (encerrando) return;
  encerrando = true;
  console.log(`[servidor] ${sinal}: encerrando…`);
  setTimeout(() => process.exit(1), 25_000).unref(); // o Render aguarda 30 s após o SIGTERM
  servidor.close();
  servidor.closeIdleConnections();
  await gerenciador.encerrar().catch((e) => console.error(safeError(e)));
  servidor.closeAllConnections(); // conexões SSE
  await disconnectPrisma().catch(() => undefined);
  process.exit(0);
}
process.on('SIGTERM', () => void encerrar('SIGTERM'));
process.on('SIGINT', () => void encerrar('SIGINT'));
process.on('unhandledRejection', (e) => console.error('[servidor] rejeição não tratada:', safeError(e)));
