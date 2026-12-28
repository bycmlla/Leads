/**
 * Único arquivo que conhece o Baileys (WhatsApp Web sem navegador, por WebSocket).
 *
 * A biblioteca só é carregada quando existe uma conexão para abrir: quem não usa não paga a memória.
 * Privacidade: nada do histórico é baixado, e mensagens de quem não é lead contatado são descartadas sem abrir.
 */
import type { AuthenticationCreds, SignalDataSet, SignalDataTypeMap, WAMessage, proto as Proto } from 'baileys' with { 'resolution-mode': 'import' };
import { variantesTelefone } from '../../db/normalize';
import { safeError } from '../../lib/redact';
import { ENVIADA } from './sessao';
import type { AvisoStatus, FabricaSocket, OpcoesFabrica, SocketWhatsapp } from './socket';

type Lib = typeof import('baileys', { with: { 'resolution-mode': 'import' } });
type ILogger = NonNullable<Parameters<Lib['makeWASocket']>[0]['logger']>;
let lib: Promise<Lib> | null = null;
export const carregarBaileys = () => (lib ??= import('baileys'));

/** Os registros da biblioteca trazem telefones e chaves: nada dela vai para o terminal. */
const mudo: ILogger = { level: 'silent', child: () => mudo, trace: () => undefined, debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };

const SEM_CONTEUDO = new Set(['protocolMessage', 'reactionMessage', 'encReactionMessage', 'pollUpdateMessage', 'keepInChatMessage', 'pinInChatMessage']);

/** Traduz o armazém cifrado para o formato da biblioteca. */
export async function estadoDaSessao(L: Lib, o: Pick<OpcoesFabrica, 'armazem'>) {
  const { BufferJSON, initAuthCreds, proto } = L;
  const ler = (s: string) => JSON.parse(s, BufferJSON.reviver);
  const escrever = (v: unknown) => JSON.stringify(v, BufferJSON.replacer);
  const salvo = (await o.armazem.ler('creds', [''])).get('');
  const creds: AuthenticationCreds = salvo ? ler(salvo) : initAuthCreds();
  return {
    creds,
    salvarCreds: () => o.armazem.gravar([{ tipo: 'creds', id: '', valor: escrever(creds) }]),
    keys: {
      async get<T extends keyof SignalDataTypeMap>(tipo: T, ids: string[]) {
        const r: { [id: string]: SignalDataTypeMap[T] } = {};
        // Só serve para votos e reações: o CRM não usa e não guarda.
        if (tipo === 'message-secret') return r;
        for (const [id, v] of await o.armazem.ler(tipo, ids)) {
          const valor = ler(v);
          r[id] = tipo === 'app-state-sync-key' ? (proto.Message.AppStateSyncKeyData.fromObject(valor) as unknown as SignalDataTypeMap[T]) : valor;
        }
        return r;
      },
      async set(dados: SignalDataSet) {
        const itens: { tipo: string; id: string; valor: string | null }[] = [];
        for (const [tipo, valores] of Object.entries(dados)) {
          if (tipo === 'message-secret') continue;
          for (const [id, v] of Object.entries(valores ?? {})) itens.push({ tipo, id, valor: v === null || v === undefined ? null : escrever(v) });
        }
        await o.armazem.gravar(itens);
      },
    },
  };
}

export const criarSocket: FabricaSocket = async (o) => {
  const L = await carregarBaileys();
  const { proto, jidNormalizedUser, isLidUser, isPnUser } = L;
  const estado = await estadoDaSessao(L, o);
  const versao = o.buscarVersao ? await L.fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10_000) }).catch(() => null) : null;

  const telefoneDoJid = (jid: string) => (isPnUser(jid) ? `+${jid.split('@')[0].split(':')[0]}` : null);
  const meu = (jid: string) => {
    const eu = estado.creds.me;
    return !!eu && (jid === jidNormalizedUser(eu.id) || (!!eu.lid && jid === jidNormalizedUser(eu.lid)));
  };
  // O WhatsApp identifica o contato pelo telefone ou por um código próprio (LID): os dois valem.
  const permitidos = new Set<string>();
  const observar = async (telefones: string[]) => {
    const usuarios = [...new Set(telefones.flatMap(variantesTelefone))].map((x) => x.slice(1));
    for (const u of usuarios) permitidos.add(`${u}@s.whatsapp.net`);
    for (const v of (await o.armazem.ler('lid-mapping', usuarios)).values()) {
      const lid: unknown = JSON.parse(v);
      if (typeof lid === 'string') permitidos.add(`${lid.split('@')[0].split(':')[0]}@lid`);
    }
  };
  // Antes de conectar: as confirmações acumuladas chegam assim que a conexão abre.
  await observar(o.contatos);
  const ignorar = (bruto: string) => {
    if (!bruto || !bruto.includes('@') || bruto.startsWith('@')) return false;
    const jid = jidNormalizedUser(bruto);
    if (meu(jid)) return false;
    return !permitidos.has(jid);
  };

  // Uma gravação por vez e na ordem: a sessão guardada nunca volta no tempo.
  let gravacoes: Promise<void> = Promise.resolve();
  const guardar = (f: () => Promise<void>) => (gravacoes = gravacoes.then(f).catch((e) => console.error('[whatsapp] sessão não gravada:', safeError(e))));

  const sock = L.makeWASocket({
    auth: { creds: estado.creds, keys: L.makeCacheableSignalKeyStore(estado.keys, mudo) },
    logger: mudo,
    browser: ['Dione CRM', 'Chrome', '1.0.0'],
    ...(versao?.isLatest ? { version: versao.version } : {}),
    markOnlineOnConnect: false, // o celular continua recebendo as notificações
    syncFullHistory: false,
    shouldSyncHistoryMessage: ({ syncType }) => syncType === proto.HistorySync.HistorySyncType.NON_BLOCKING_DATA,
    shouldIgnoreJid: ignorar,
    emitOwnEvents: false,
    generateHighQualityLinkPreview: false,
    countryCode: 'BR',
    recentMessageCache: { maxMessages: 50 },
    getMessage: async ({ id, fromMe }) => {
      if (!id || fromMe === false) return undefined;
      const salva = (await o.armazem.ler(ENVIADA, [id]).catch(() => new Map<string, string>())).get(id);
      return salva ? proto.Message.decode(Buffer.from(salva, 'base64')) : undefined;
    },
  });

  const { ouvinte } = o;
  let fechado = false;
  const fechar = (codigo: number | null, motivo: string) => {
    if (fechado) return;
    fechado = true;
    ouvinte.aoFechar(codigo, motivo);
  };

  sock.ev.on('creds.update', () => void guardar(estado.salvarCreds));
  sock.ev.on('connection.update', (u) => {
    if (u.qr) ouvinte.aoQr(u.qr);
    if (u.connection === 'open') {
      const eu = estado.creds.me;
      ouvinte.aoConectar({ numero: (eu && telefoneDoJid(jidNormalizedUser(eu.id))) || '', nome: eu?.name && eu.name !== '~' ? eu.name : null });
    }
    if (u.connection === 'close') {
      const e = u.lastDisconnect?.error as (Error & { output?: { statusCode?: number } }) | undefined;
      fechar(e?.output?.statusCode ?? null, e?.message ?? 'conexão encerrada');
    }
  });

  // Confirmação do servidor do WhatsApp: a biblioteca só avisa quando há erro, então o "ok" é lido direto.
  sock.ws.on('CB:ack,class:message', (no: { attrs: Record<string, string | undefined> }) => {
    const { id, error } = no.attrs;
    if (id) ouvinte.aoStatus(error ? { mensagemId: id, status: 'FALHOU', codigo: error } : { mensagemId: id, status: 'ENVIADA' });
  });
  const S = proto.WebMessageInfo.Status;
  sock.ev.on('messages.update', (atualizacoes) => {
    for (const { key, update } of atualizacoes) {
      if (!key.fromMe || !key.id || update.status === null || update.status === undefined) continue;
      const status: AvisoStatus['status'] | null =
        update.status === S.ERROR ? 'FALHOU' : update.status === S.SERVER_ACK ? 'ENVIADA' : update.status === S.DELIVERY_ACK ? 'ENTREGUE' : update.status === S.READ || update.status === S.PLAYED ? 'LIDA' : null;
      if (status) ouvinte.aoStatus({ mensagemId: key.id, status, ...(status === 'FALHOU' ? { codigo: update.messageStubParameters?.[0] ?? 'ERRO' } : {}) });
    }
  });
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) void receber(m).catch(() => undefined);
  });

  async function receber(m: WAMessage) {
    const jid = m.key.remoteJid && jidNormalizedUser(m.key.remoteJid);
    if (!jid || !m.key.id || m.key.fromMe || meu(jid) || !(isPnUser(jid) || isLidUser(jid))) return;
    const conteudo = L.normalizeMessageContent(m.message ?? undefined);
    const tipo = L.getContentType(conteudo);
    if (!conteudo || !tipo || SEM_CONTEUDO.has(tipo)) return;
    const alt = m.key.remoteJidAlt ? jidNormalizedUser(m.key.remoteJidAlt) : null;
    const pn = [jid, alt, isLidUser(jid) ? await sock.signalRepository.lidMapping.getPNForLID(jid) : null].map((x) => (x ? telefoneDoJid(jidNormalizedUser(x)) : null)).find(Boolean);
    if (!pn) return;
    const texto = conteudo.conversation ?? conteudo.extendedTextMessage?.text ?? conteudo.imageMessage?.caption ?? conteudo.videoMessage?.caption ?? '';
    ouvinte.aoReceber({ mensagemId: m.key.id, de: pn, em: new Date(Number(m.messageTimestamp ?? 0) * 1000 || Date.now()), texto });
  }

  const socket: SocketWhatsapp = {
    codigoPareamento: (telefone) => sock.requestPairingCode(telefone),
    async localizar(telefones) {
      const variantes = [...new Set(telefones.flatMap(variantesTelefone))];
      const achados = ((await sock.onWhatsApp(...variantes)) ?? []).filter((r) => r.exists);
      for (const r of achados) {
        const jid = jidNormalizedUser(r.jid);
        const telefone = telefoneDoJid(jid);
        // A resposta precisa ser de um dos números pedidos: nunca confia em outro endereço.
        if (telefone && variantes.includes(telefone)) {
          await observar([telefone]);
          const lid = await sock.signalRepository.lidMapping.getLIDForPN(jid).catch(() => null);
          if (lid) permitidos.add(jidNormalizedUser(lid));
          return { jid, telefone };
        }
      }
      return null;
    },
    async montar(jid, parte, mensagemId) {
      const conteudo = parte.imagem
        ? {
            image: parte.imagem.dados,
            mimetype: parte.imagem.tipo,
            ...(parte.texto ? { caption: parte.texto } : {}),
            ...(parte.imagem.miniatura ? { jpegThumbnail: parte.imagem.miniatura.toString('base64') } : {}),
            ...(parte.imagem.largura && parte.imagem.altura ? { width: parte.imagem.largura, height: parte.imagem.altura } : {}),
          }
        : { text: parte.texto ?? '', linkPreview: null };
      const m = await L.generateWAMessage(jid, conteudo, { logger: mudo, userJid: estado.creds.me!.id, upload: sock.waUploadToServer, messageId: mensagemId });
      return m.message;
    },
    async transmitir(jid, montada, mensagemId) {
      const msg = montada as Proto.IMessage;
      await o.armazem.gravar([{ tipo: ENVIADA, id: mensagemId, valor: Buffer.from(proto.Message.encode(proto.Message.fromObject(msg)).finish()).toString('base64') }]).catch(() => undefined);
      await sock.relayMessage(jid, msg, { messageId: mensagemId });
    },
    async restricao() {
      const r = await sock.fetchAccountReachoutTimelock().catch(() => null);
      if (!r?.isActive) return null;
      return `o WhatsApp restringiu conversas novas desta conta${r.timeEnforcementEnds ? ` até ${r.timeEnforcementEnds.toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })}` : ''}.`;
    },
    async encerrar() {
      fechado = true;
      await Promise.resolve(sock.end(undefined)).catch(() => undefined);
      await gravacoes;
    },
    async desvincular() {
      fechado = true;
      await Promise.race([sock.logout(), new Promise((ok) => setTimeout(ok, 8_000))]).catch(() => undefined);
      await Promise.resolve(sock.end(undefined)).catch(() => undefined);
      await gravacoes;
    },
  };
  return socket;
};
