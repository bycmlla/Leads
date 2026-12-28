/**
 * WhatsApp da própria corretora, conectado por QR Code/código (Baileys). A conexão fica em ../baileys/conexao.ts; aqui só
 * se traduz o contrato comum dos provedores. Não usa template: o texto vai como foi gerado.
 *
 * Não é a API oficial: o WhatsApp não autoriza automação por esta via e pode bloquear o número (docs/whatsapp-alternativas.md).
 */
import { safeError } from '../../lib/redact';
import { conexoesWhatsapp } from '../baileys/conexao';
import { abrirImagemLocal, baixarImagem, MAX_IMAGENS_ENVIO, montarPartes } from '../midia';
import type { EnvioPreparado, MensagemSaida, ProvedorWhatsapp, ResultadoEnvio, SituacaoConta } from './tipos';

/** O WhatsApp está limitando conversas novas desta conta: insistir piora. */
const RESTRITO = '463';

export function erroDoWhatsapp(codigo: string | undefined): Pick<ResultadoEnvio, 'erroCodigo' | 'erro' | 'escopo' | 'temporario'> {
  if (codigo === RESTRITO) return { erroCodigo: RESTRITO, erro: 'O WhatsApp está limitando conversas novas deste número por enquanto.', escopo: 'conta' };
  if (codigo === 'BLOQUEADO') return { erroCodigo: codigo, erro: 'Envio bloqueado pelo modo de teste.' };
  if (codigo === 'DESCONECTADO') return { erroCodigo: codigo, erro: 'O WhatsApp da corretora está desconectado.', temporario: true };
  return { erroCodigo: codigo ?? 'ERRO', erro: `O WhatsApp recusou a mensagem${codigo ? ` (código ${codigo})` : ''}.` };
}

export class Baileys implements ProvedorWhatsapp {
  readonly id = 'baileys' as const;
  readonly real = true;
  readonly semTemplate = true;

  constructor(private readonly corretorId: string) {}

  async verificar(): Promise<SituacaoConta> {
    if (!conexoesWhatsapp.conectado(this.corretorId)) return { ok: false, detalhe: 'O WhatsApp da corretora não está conectado neste servidor. Abra "Meu WhatsApp" para conectar.' };
    const restricao = await conexoesWhatsapp.restricao(this.corretorId);
    if (restricao) return { ok: false, detalhe: restricao, bloqueio: { codigo: RESTRITO, motivo: restricao } };
    return { ok: true, detalhe: 'WhatsApp da corretora conectado e pronto.' };
  }

  async statusTemplate() {
    return null;
  }

  async preparar(m: MensagemSaida): Promise<EnvioPreparado> {
    let partes;
    try {
      const imagens = [];
      for (const url of m.imagens.slice(0, MAX_IMAGENS_ENVIO)) imagens.push(await baixarImagem(url));
      if (!imagens.length && m.imagemLocal) imagens.push(await abrirImagemLocal(m.imagemLocal.caminho));
      partes = montarPartes(m.texto, imagens);
    } catch (e) {
      return { recusa: { ok: false, erroCodigo: 'IMAGEM', erro: `Não foi possível abrir a imagem do empreendimento: ${safeError(e)}`, temporario: true } };
    }
    const p = await conexoesWhatsapp.preparar(this.corretorId, m.telefone, partes, { porPessoa: m.porPessoa });
    if ('recusa' in p) return { recusa: { ok: false, erroCodigo: p.recusa.codigo, erro: p.recusa.erro, temporario: p.recusa.temporario } };
    return {
      mensagemId: p.mensagemId,
      enviar: async () => {
        const r = await p.enviar();
        if (r.ok) return { ok: true, provedorMensagemId: r.mensagemId, extrasFalhas: r.extrasFalhas };
        if (r.incerto) return { ok: false, erroCodigo: 'INCERTO', erro: 'O WhatsApp não confirmou o envio a tempo. Confira a conversa antes de reenviar.' };
        return { ok: false, ...erroDoWhatsapp(r.codigo) };
      },
    };
  }
}
