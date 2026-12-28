/**
 * Provedor de mentira para desenvolver e testar o fluxo inteiro sem a Meta. Nenhuma chamada externa.
 *
 * Só existe com o banco descartável (AMBIENTE.whatsappSimulador): em um banco com clientes reais ele marcaria como
 * enviada uma mensagem que ninguém recebeu.
 *
 * O final do telefone escolhe o que acontece:
 *   …0001 conta bloqueada (131031)          …0002 sem resposta, e depois o webhook confirma que chegou
 *   …0003 número sem WhatsApp (131026)      …0004 limite de envio na 1ª tentativa, depois envia
 *   …0005 aceita, mas a entrega falha       outros: aceita, entregue e lida
 */
import { escopoDoErro } from './cloud-api';
import type { EventoStatus, MensagemSaida, ProvedorWhatsapp, ResultadoEnvio } from './tipos';

export const simulador = {
  enviadas: [] as MensagemSaida[],
  /** Avisos de entrega ainda não processados: quem usa o simulador os entrega (como faria o webhook). */
  avisos: [] as EventoStatus[],
  contaBloqueada: false,
  tentativas: new Map<string, number>(),
};

let seq = 0;
const recusa = (erroCodigo: string, erro: string, temporario = false): ResultadoEnvio => ({ ok: false, erroCodigo, erro: `${erro} (simulação)`, temporario, escopo: escopoDoErro(erroCodigo) });

export class Simulado implements ProvedorWhatsapp {
  readonly id = 'simulado' as const;
  readonly real = false;

  async verificar() {
    if (simulador.contaBloqueada) return { ok: false, detalhe: 'Conta bloqueada (simulação).', bloqueio: { codigo: '131031', motivo: 'Conta bloqueada (simulação).' } };
    return { ok: true, numero: '+55 71 90000-0000', nomeConta: 'Conta simulada', detalhe: 'Simulador ativo: nenhuma mensagem sai de verdade.' };
  }

  async statusTemplate() {
    return 'APPROVED';
  }

  async preparar(m: MensagemSaida) {
    return { enviar: async () => this.enviar(m) };
  }

  private enviar(m: MensagemSaida): ResultadoEnvio {
    const fim = m.telefone.slice(-4);
    const vez = (simulador.tentativas.get(m.referencia) ?? 0) + 1;
    simulador.tentativas.set(m.referencia, vez);
    if (simulador.contaBloqueada || fim === '0001') return recusa('131031', 'Conta do WhatsApp bloqueada');
    if (fim === '0003') return recusa('131026', 'Número sem WhatsApp');
    if (fim === '0004' && vez === 1) return recusa('130429', 'Limite de envio atingido', true);

    const id = `simulado.${++seq}.${m.referencia.slice(-8)}`;
    const aviso = (status: EventoStatus['status'], seg: number, extra: Partial<EventoStatus> = {}) =>
      simulador.avisos.push({ provedorMensagemId: id, referencia: m.referencia, status, em: new Date(Date.now() + seg * 1000), eventoId: `${id}:${status}`, ...extra });
    simulador.enviadas.push(m);
    aviso('ENVIADA', 0);
    if (fim === '0005') aviso('FALHOU', 1, { erro: { codigo: '131031', mensagem: 'Conta bloqueada depois do envio (simulação)', escopo: 'conta' } });
    else {
      aviso('ENTREGUE', 1);
      aviso('LIDA', 2);
    }
    if (fim === '0002') return { ok: false, erroCodigo: 'INCERTO', erro: 'O simulador não respondeu a tempo. Confira a conversa antes de reenviar.' };
    return { ok: true, provedorMensagemId: id };
  }
}
