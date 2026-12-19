/**
 * Integrações por corretor (PORTAL, WHATSAPP, TELEGRAM) em integracoes_corretor.
 * Segredos cifrados (AES-256-GCM); a API devolve apenas se estão configurados, nunca o valor.
 */
import type { Prisma } from '../generated/prisma/client';
import { getPrisma } from '../db/client';
import { loadConfig, type PortalConfig } from '../lib/config';
import { AMBIENTE } from '../servidor/ambiente';
import { cifrar, decifrar, mascarar } from '../servidor/cripto';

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

// ----------------------------------------------------------------------------- visão para o painel (sem segredos)

export async function conexoesDoCorretor(corretorId: string) {
  const db = getPrisma();
  const [portal, whatsapp, telegram, robo, sessao, cred] = await Promise.all([
    lerIntegracao(corretorId, 'PORTAL'),
    lerIntegracao(corretorId, 'WHATSAPP'),
    lerIntegracao(corretorId, 'TELEGRAM'),
    db.estadoRobo.findUnique({ where: { corretorId } }),
    db.sessaoPortal.findFirst({ where: { corretorId }, orderBy: { autenticadaEm: 'desc' } }),
    credenciaisPortal(corretorId),
  ]);
  const sessaoEstado = !sessao ? 'INEXISTENTE' : sessao.status === 'ATIVA' ? 'ATIVA' : sessao.status === 'AGUARDANDO_INTERVENCAO' ? 'AGUARDANDO_INTERVENCAO' : 'EXPIRADA';
  const portalEstado: EstadoConexao = !cred ? 'NAO_CONFIGURADO' : portal.estado === 'NAO_CONFIGURADO' ? 'DESCONECTADO' : portal.estado;
  const tSegredos = await lerSegredosSeguros(corretorId, 'TELEGRAM');
  const wSegredos = await lerSegredosSeguros(corretorId, 'WHATSAPP');
  const wConfigurado = !!(whatsapp.config.phoneNumberId && wSegredos?.accessToken);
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
      estado: (wConfigurado ? (whatsapp.estado === 'NAO_CONFIGURADO' ? 'DESCONECTADO' : whatsapp.estado) : 'NAO_CONFIGURADO') as EstadoConexao,
      provedor: 'META_CLOUD_API' as const,
      numero: (whatsapp.config.numero as string) ?? null,
      nomeConta: (whatsapp.config.nomeConta as string) ?? null,
      configurado: wConfigurado,
      phoneNumberId: (whatsapp.config.phoneNumberId as string) ?? null,
      wabaId: (whatsapp.config.wabaId as string) ?? null,
      modeloPadrao: (whatsapp.config.modeloPadrao as string) ?? null,
      webhookUrl: AMBIENTE.urlPublica ? `${AMBIENTE.urlPublica}/api/webhooks/whatsapp` : null,
      ultimaVerificacaoEm: whatsapp.ultimaVerificacaoEm?.toISOString() ?? null,
      detalhe: wConfigurado
        ? (whatsapp.detalhe ?? 'Credenciais salvas. Use "Testar" para validar com a Meta.') + (AMBIENTE.whatsappEnvioReal ? '' : ' Envio real desligado no servidor.')
        : 'Integração ainda não configurada. Enquanto isso, a corretora pode copiar a mensagem ou abrir a conversa no WhatsApp.',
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
