/**
 * Configuração do servidor (variáveis de ambiente). Nenhum valor secreto é impresso.
 *
 * Em desenvolvimento, JWT_SECRET e APP_ENCRYPTION_KEY ausentes são gerados UMA vez e guardados em
 * backend/.auth/segredos-dev.json (ignorado pelo git), para que o login e os segredos cifrados
 * sobrevivam a reinícios. Em produção (NODE_ENV=production) as duas variáveis são obrigatórias.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizarTelefone } from '../db/normalize';
import { PROJECT_ROOT } from '../lib/config';

const env = process.env;
const lista = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const bool = (v: string | undefined, padrao = false) => (v === undefined || v === '' ? padrao : /^(1|true|sim|yes|on)$/i.test(v.trim()));

export const PRODUCAO = env.NODE_ENV === 'production';

function segredoDev(nome: 'JWT_SECRET' | 'APP_ENCRYPTION_KEY'): string {
  const valor = env[nome]?.trim();
  if (valor) return valor;
  if (PRODUCAO) throw new Error(`Variável obrigatória em produção ausente: ${nome} (veja backend/.env.example).`);
  const arquivo = path.join(PROJECT_ROOT, '.auth', 'segredos-dev.json');
  let dados: Record<string, string> = {};
  try {
    dados = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
  } catch {
    /* primeira execução */
  }
  if (!dados[nome]) {
    dados[nome] = crypto.randomBytes(32).toString('base64');
    fs.mkdirSync(path.dirname(arquivo), { recursive: true });
    fs.writeFileSync(arquivo, JSON.stringify(dados, null, 2), { mode: 0o600 });
  }
  return dados[nome];
}

function chaveCifra(): Buffer {
  const bruto = segredoDev('APP_ENCRYPTION_KEY');
  const chave = /^[0-9a-f]{64}$/i.test(bruto) ? Buffer.from(bruto, 'hex') : Buffer.from(bruto, 'base64');
  if (chave.length !== 32) throw new Error('APP_ENCRYPTION_KEY deve ter 32 bytes (64 caracteres hex ou base64 de 32 bytes).');
  return chave;
}

export const AMBIENTE = {
  producao: PRODUCAO,
  nome: env.APP_ENV?.trim() || (PRODUCAO ? 'produção' : 'desenvolvimento'),
  versao: env.RENDER_GIT_COMMIT?.slice(0, 7) || env.npm_package_version || '1.0.0',
  porta: Number(env.PORT) || 3000,
  host: env.HOST?.trim() || '0.0.0.0',
  jwtSegredo: new TextEncoder().encode(segredoDev('JWT_SECRET')),
  jwtValidadeHoras: Number(env.JWT_VALIDADE_HORAS) || 12,
  chaveCifra: chaveCifra(),
  /** Origens liberadas no CORS. Em desenvolvimento, o Vite local é liberado por padrão. */
  corsOrigens: lista(env.CORS_ORIGINS).length ? lista(env.CORS_ORIGINS) : PRODUCAO ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173'],
  /** Armazenamento persistente (books enviados, perfis do navegador). No Render: um Persistent Disk. */
  storageDir: path.resolve(env.STORAGE_DIR?.trim() || path.join(PROJECT_ROOT, 'storage')),
  /** URL pública da API (exibida para configurar o webhook da Meta). */
  urlPublica: env.PUBLIC_API_URL?.trim().replace(/\/$/, '') || null,
  fusoPadrao: env.FUSO_PADRAO?.trim() || 'America/Bahia',
  /** Liga o AutomationManager neste processo (desligue para rodar só a API). */
  automacoesNesteProcesso: bool(env.AUTOMACOES_ATIVAS, true),
  /** Chromium sem janela. No servidor (Linux) é obrigatório; localmente pode ser false para acompanhar. */
  playwrightHeadless: bool(env.PLAYWRIGHT_HEADLESS, true),
  /**
   * TRAVAS DE AÇÕES REAIS — desligadas por padrão. Só podem ser ligadas no servidor, nunca pelo painel.
   *  • PORTAL_ACOES_REAIS: permite as escritas do próprio portal para Online/Health-Check e aceite.
   *  • WHATSAPP_ENVIO_REAL: permite chamadas reais de envio à Cloud API da Meta.
   */
  portalAcoesReais: bool(env.PORTAL_ACOES_REAIS),
  whatsappEnvioReal: bool(env.WHATSAPP_ENVIO_REAL),
  /**
   * Único número que pode receber mensagens enquanto o MODO DE TESTE estiver ativo (é o padrão). Vazio = nem o teste envia.
   * Não depende de WHATSAPP_ENVIO_REAL, que libera só o modo produção.
   */
  whatsappTesteNumero: normalizarTelefone(env.WHATSAPP_TESTE_NUMERO),
  whatsappVerifyToken: env.WHATSAPP_VERIFY_TOKEN?.trim() || null,
  whatsappAppSecret: env.WHATSAPP_APP_SECRET?.trim() || null,
  whatsappApiVersao: env.WHATSAPP_API_VERSAO?.trim() || 'v23.0',
  /** Webhook da 360dialog: ela não assina o corpo, então o CRM exige este segredo no cabeçalho Authorization. */
  whatsappWebhookSegredo: env.WHATSAPP_WEBHOOK_SEGREDO?.trim() || null,
  /**
   * Domínio dos links com prévia (imagem do empreendimento na conversa), apontado para esta API. Aparece para o
   * cliente: use um endereço da corretora (ex.: https://link.seusite.com.br). Vazio = o link do site vai direto.
   */
  linkPrevia: env.LINK_PREVIA_URL?.trim().replace(/\/$/, '') || null,
  /** E-mails de alerta (Resend). Sem as duas primeiras, nenhum e-mail é enviado. */
  resendChave: env.RESEND_API_KEY?.trim() || null,
  /** Ex.: "Dione CRM <avisos@seudominio.com.br>" (domínio verificado no Resend). */
  emailRemetente: env.EMAIL_REMETENTE?.trim() || null,
  /** Endereço do painel, para os botões dos e-mails (ex.: https://usuario.github.io/Leads). */
  painelUrl: env.PAINEL_URL?.trim().replace(/\/$/, '') || null,
  /** Outros e-mails que também recebem os alertas, além da corretora e dos administradores cadastrados. */
  alertaEmails: lista(env.ALERTA_EMAILS),
  /** Simulador de WhatsApp: só com o banco descartável dos testes, nunca com clientes reais. */
  whatsappSimulador: !PRODUCAO && env.DIONE_BANCO_LOCAL === '1' && bool(env.WHATSAPP_SIMULADOR),
  /** Identificador desta instância (lease das automações). */
  instancia: `${env.RENDER_INSTANCE_ID?.trim() || os.hostname()}:${process.pid}`,
  iniciadoEm: new Date(),
};

export const DIR_PERFIS_NAVEGADOR = path.join(AMBIENTE.storageDir, 'navegador');
