/**
 * Integrações por corretor (PORTAL, WHATSAPP, TELEGRAM) em integracoes_corretor.
 * Segredos cifrados (AES-256-GCM); a API devolve apenas se estão configurados, nunca o valor.
 */
import type { Prisma } from '../generated/prisma/client';
import { getPrisma } from '../db/client';
import { loadConfig, type PortalConfig } from '../lib/config';
import { AMBIENTE } from '../servidor/ambiente';
import { cifrar, decifrar, mascarar } from '../servidor/cripto';
import { lerConexao, type EstadoWhatsapp } from '../whatsapp/estado';
import type { IdProvedor } from '../whatsapp/provedores/tipos';

export type TipoIntegracao = 'PORTAL' | 'WHATSAPP' | 'TELEGRAM';
export type EstadoConexao = 'CONECTADO' | 'DESCONECTADO' | 'CONECTANDO' | 'ERRO' | 'NAO_CONFIGURADO';

export interface Integracao {
  tipo: TipoIntegracao;
  ativo: boolean;
  config: Record<string, unknown>;
  temSegredos: boolean;
  conta: string | null;
  estado: EstadoConexao;
  detalhe: string | null;
  ultimaVerificacaoEm: Date | null;
}

const contexto = (corretorId: string, tipo: TipoIntegracao) => `${corretorId}:${tipo}`;

export async function lerIntegracao(corretorId: string, tipo: TipoIntegracao): Promise<Integracao> {
  const r = await getPrisma().integracaoCorretor.findUnique({ where: { corretorId_tipo: { corretorId, tipo } } });
  return {
    tipo,
    ativo: r?.ativo ?? false,
    config: (r?.config as Record<string, unknown>) ?? {},
    temSegredos: !!r?.segredosCifrados,
    conta: r?.conta ?? null,
    estado: (r?.estado as EstadoConexao) ?? 'NAO_CONFIGURADO',
    detalhe: r?.detalhe ?? null,
    ultimaVerificacaoEm: r?.ultimaVerificacaoEm ?? null,
  };
}

export async function lerSegredos(corretorId: string, tipo: TipoIntegracao): Promise<Record<string, string> | null> {
  const r = await getPrisma().integracaoCorretor.findUnique({ where: { corretorId_tipo: { corretorId, tipo } } });
  if (!r?.segredosCifrados || !r.cifraIv || !r.cifraTag) return null;
  return decifrar({ dados: r.segredosCifrados, iv: r.cifraIv, tag: r.cifraTag }, contexto(corretorId, tipo));
}

/** Atualiza a integração. `segredos` substitui os anteriores mesclando chaves (campo vazio mantém o atual). */
export async function salvarIntegracao(
  corretorId: string,
  tipo: TipoIntegracao,
  dados: { ativo?: boolean; config?: Record<string, unknown>; segredos?: Record<string, string | undefined>; conta?: string | null; estado?: EstadoConexao; detalhe?: string | null; verificadoAgora?: boolean },
) {
  const db = getPrisma();
  let cifra: { segredosCifrados: Uint8Array<ArrayBuffer>; cifraIv: Uint8Array<ArrayBuffer>; cifraTag: Uint8Array<ArrayBuffer> } | undefined;
  if (dados.segredos) {
    const atuais = (await lerSegredos(corretorId, tipo)) ?? {};
    const novos = { ...atuais };
    for (const [k, v] of Object.entries(dados.segredos)) if (v) novos[k] = v;
    const c = cifrar(novos, contexto(corretorId, tipo));
    cifra = { segredosCifrados: c.dados, cifraIv: c.iv, cifraTag: c.tag };
  }
  const atual = await db.integracaoCorretor.findUnique({ where: { corretorId_tipo: { corretorId, tipo } } });
  const config = dados.config ? ({ ...((atual?.config as object) ?? {}), ...dados.config } as Prisma.InputJsonValue) : undefined;
  const comum = {
    ...(dados.ativo !== undefined ? { ativo: dados.ativo } : {}),
    ...(config ? { config } : {}),
    ...(cifra ?? {}),
    ...(dados.conta !== undefined ? { conta: dados.conta } : {}),
    ...(dados.estado ? { estado: dados.estado } : {}),
    ...(dados.detalhe !== undefined ? { detalhe: dados.detalhe?.slice(0, 300) ?? null } : {}),
    ...(dados.verificadoAgora ? { ultimaVerificacaoEm: new Date() } : {}),
  };
  return db.integracaoCorretor.upsert({
    where: { corretorId_tipo: { corretorId, tipo } },
    create: { corretorId, tipo, ...comum },
    update: comum,
  });
}

/** Atualiza só o estado/detalhe (usado pelos serviços de automação). */
export function atualizarEstadoIntegracao(corretorId: string, tipo: TipoIntegracao, estado: EstadoConexao, detalhe: string, extra: { conta?: string | null } = {}) {
  return salvarIntegracao(corretorId, tipo, { estado, detalhe, verificadoAgora: true, ...extra });
}

// ----------------------------------------------------------------------------- portal

export function urlPortal(): string | null {
  const v = process.env.PORTAL_URL?.trim() || process.env.link?.trim();
  if (!v) return null;
  try {
    return new URL(v).toString();
  } catch {
    return null;
  }
}

/**
 * Credenciais do portal do corretor: cadastradas no painel (cifradas) ou, para o corretor marcado com
 * credencial_ref = "env", as variáveis link/login/senha do .env (compatibilidade com os scripts da etapa 1).
 */
export async function credenciaisPortal(corretorId: string): Promise<(PortalConfig & { origem: 'painel' | 'env' }) | null> {
  const s = await lerSegredos(corretorId, 'PORTAL');
  const url = urlPortal();
  if (s?.usuario && s.senha && url) return { url, login: s.usuario, senha: s.senha, origem: 'painel' };
  const c = await getPrisma().corretor.findUnique({ where: { id: corretorId }, select: { credencialRef: true } });
  if (c?.credencialRef === 'env') {
    try {
      return { ...loadConfig(), origem: 'env' };
    } catch {
      return null;
    }
  }
  return null;
}

// ----------------------------------------------------------------------------- WhatsApp

/** Provedor em uso e se há credencial para ele. Quem nunca escolheu continua na Meta, como antes. */
export function provedorDaConfig(config: Record<string, unknown>, segredos: Record<string, string> | null): { provedor: IdProvedor; configurado: boolean } {
  const escolhido = config.provedor as IdProvedor | undefined;
  const provedor = !escolhido || (escolhido === 'simulado' && !AMBIENTE.whatsappSimulador) ? 'meta' : escolhido;
  const configurado = provedor === 'meta' ? !!(config.phoneNumberId && segredos?.accessToken) : provedor === '360dialog' ? !!segredos?.chave360dialog : true;
  return { provedor, configurado };
}

/** O que falta para o envio assistido funcionar por inteiro (sem isso a mensagem continua pronta na ficha do cliente). */
export function pendenciasAssistido(telegramPronto: boolean): string[] {
  return [
    ...(telegramPronto ? [] : ['Telegram não configurado ou desligado: o aviso chega só pelo sino do painel.']),
    ...(AMBIENTE.urlPublica ? [] : ['PUBLIC_API_URL não definida no servidor: o aviso vai sem o botão que abre a mensagem pronta.']),
  ];
}

const ESTADO_QR: Record<EstadoWhatsapp, EstadoConexao> = { NAO_CONFIGURADO: 'NAO_CONFIGURADO', CONECTADO: 'CONECTADO', RECONECTANDO: 'CONECTANDO', DESCONECTADO: 'DESCONECTADO' };
const DETALHE_QR: Record<EstadoWhatsapp, string> = {
  NAO_CONFIGURADO: 'Nenhum WhatsApp vinculado. Conecte em "Meu WhatsApp".',
  CONECTADO: 'WhatsApp da corretora conectado.',
  RECONECTANDO: 'Restabelecendo a conexão automaticamente. As mensagens aguardam na fila.',
  DESCONECTADO: 'WhatsApp desconectado. As mensagens aguardam na fila.',
};

// ----------------------------------------------------------------------------- visão para o painel (sem segredos)

export async function conexoesDoCorretor(corretorId: string) {
  const db = getPrisma();
  const [portal, whatsapp, telegram, robo, sessao, cred, qr] = await Promise.all([
    lerIntegracao(corretorId, 'PORTAL'),
    lerIntegracao(corretorId, 'WHATSAPP'),
    lerIntegracao(corretorId, 'TELEGRAM'),
    db.estadoRobo.findUnique({ where: { corretorId } }),
    db.sessaoPortal.findFirst({ where: { corretorId }, orderBy: { autenticadaEm: 'desc' } }),
    credenciaisPortal(corretorId),
    lerConexao(corretorId),
  ]);
  const sessaoEstado = !sessao ? 'INEXISTENTE' : sessao.status === 'ATIVA' ? 'ATIVA' : sessao.status === 'AGUARDANDO_INTERVENCAO' ? 'AGUARDANDO_INTERVENCAO' : 'EXPIRADA';
  const portalEstado: EstadoConexao = !cred ? 'NAO_CONFIGURADO' : portal.estado === 'NAO_CONFIGURADO' ? 'DESCONECTADO' : portal.estado;
  const tSegredos = await lerSegredosSeguros(corretorId, 'TELEGRAM');
  const wSegredos = await lerSegredosSeguros(corretorId, 'WHATSAPP');
  const { provedor, configurado: wConfigurado } = provedorDaConfig(whatsapp.config, wSegredos);
  const assistido = provedor === 'assistido';
  const porQr = provedor === 'baileys';
  const estadoQr = qr?.estado ?? 'NAO_CONFIGURADO';
  const emTeste = !qr?.producaoDesde;
  const bloqueio = !assistido && (whatsapp.config.bloqueio as { codigo: string; motivo: string; desde: string } | null | undefined);
  const caminhoWebhook = { meta: '/api/webhooks/whatsapp', '360dialog': '/api/webhooks/whatsapp/360dialog', baileys: null, assistido: null, simulado: null }[provedor];
  const tConfigurado = !!(telegram.config.chatId && tSegredos?.botToken);
  return {
    portal: {
      estado: portalEstado,
      conta: cred ? mascarar(cred.login) : null,
      sessao: sessaoEstado,
      presenca: robo?.presencaPortal ?? 'DESCONHECIDA',
      ultimaVerificacaoEm: portal.ultimaVerificacaoEm?.toISOString() ?? robo?.ultimoHeartbeatEm?.toISOString() ?? null,
      ultimoLoginEm: sessao?.autenticadaEm.toISOString() ?? null,
      credenciaisConfiguradas: !!cred,
      somenteLeitura: !AMBIENTE.portalAcoesReais,
      detalhe: !cred
        ? urlPortal()
          ? 'Credenciais do Portal GO ainda não cadastradas.'
          : 'URL do portal não configurada no servidor (PORTAL_URL).'
        : (portal.detalhe ?? 'Credenciais salvas. Ligue o monitoramento para conectar.'),
    },
    whatsapp: {
      estado: (assistido ? 'CONECTADO' : porQr ? ESTADO_QR[estadoQr] : wConfigurado ? (whatsapp.estado === 'NAO_CONFIGURADO' ? 'DESCONECTADO' : whatsapp.estado) : 'NAO_CONFIGURADO') as EstadoConexao,
      provedor,
      /** A conta não pode enviar: as mensagens estão indo prontas para a corretora. */
      bloqueio: bloqueio ? { codigo: bloqueio.codigo, motivo: bloqueio.motivo, desde: bloqueio.desde } : null,
      numero: assistido ? null : porQr ? (qr?.numero ?? null) : ((whatsapp.config.numero as string) ?? null),
      nomeConta: porQr ? (qr?.nome ?? null) : ((whatsapp.config.nomeConta as string) ?? null),
      /** Modo de teste: só o número de teste recebe mensagens. */
      modo: (emTeste ? 'TESTE' : 'PRODUCAO') as 'TESTE' | 'PRODUCAO',
      configurado: wConfigurado,
      phoneNumberId: (whatsapp.config.phoneNumberId as string) ?? null,
      phoneNumberId360: (whatsapp.config.phoneNumberId360 as string) ?? null,
      wabaId: (whatsapp.config.wabaId as string) ?? null,
      modeloPadrao: (whatsapp.config.modeloPadrao as string) ?? null,
      webhookUrl: AMBIENTE.urlPublica && caminhoWebhook ? `${AMBIENTE.urlPublica}${caminhoWebhook}` : null,
      ultimaVerificacaoEm: (porQr ? qr?.ultimaConexaoEm : whatsapp.ultimaVerificacaoEm)?.toISOString() ?? null,
      detalhe: assistido
        ? ['Envio assistido: a mensagem vai pronta e a corretora envia do próprio celular.', ...pendenciasAssistido(tConfigurado && telegram.ativo)].join(' ')
        : porQr
        ? [DETALHE_QR[estadoQr], ...(estadoQr !== 'CONECTADO' && qr?.motivo ? [qr.motivo] : []), emTeste ? 'Modo de teste: nada sai sozinho para clientes, só pelo botão da ficha.' : AMBIENTE.whatsappEnvioReal ? 'Modo produção ligado.' : 'Envio real desligado no servidor.'].join(' ')
        : wConfigurado
        ? (whatsapp.detalhe ?? 'Credenciais salvas. Use "Testar" para validar a conta.') + (AMBIENTE.whatsappEnvioReal ? '' : ' Envio real desligado no servidor.')
        : 'API ainda não configurada. Enquanto isso, use o envio assistido: a mensagem vai pronta para a corretora enviar do celular.',
    },
    telegram: {
      estado: (tConfigurado ? (telegram.estado === 'NAO_CONFIGURADO' ? 'DESCONECTADO' : telegram.estado) : 'NAO_CONFIGURADO') as EstadoConexao,
      ativo: telegram.ativo,
      configurado: tConfigurado,
      chatId: (telegram.config.chatId as string) ?? null,
      nomeBot: (telegram.config.nomeBot as string) ?? null,
      eventos: ((telegram.config.eventos as string[]) ?? ['NOVO_LEAD', 'ERRO', 'SESSAO_EXPIRADA']) as never[],
      ultimaVerificacaoEm: telegram.ultimaVerificacaoEm?.toISOString() ?? null,
      detalhe: tConfigurado ? (telegram.detalhe ?? 'Configurado. Use "Testar conexão".') : 'Integração ainda não configurada.',
    },
  };
}

async function lerSegredosSeguros(corretorId: string, tipo: TipoIntegracao) {
  try {
    return await lerSegredos(corretorId, tipo);
  } catch {
    // Chave de cifra trocada: trata como não configurado (o painel pede para recadastrar).
    return null;
  }
}
