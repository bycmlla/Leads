/**
 * Filas duráveis sobre a tabela `tarefas_fila` (sem Redis nem serviços extras).
 *
 *   extracao:<corretor>  ficha do cliente + preparo da mensagem  (precisa da sessão do portal)
 *   registro:<corretor>  fase/anotação no GO CRM                  (precisa da sessão do portal)
 *   whatsapp             envio do primeiro contato                (não depende do portal)
 *   whatsapp-segunda     a segunda mensagem do mesmo contato      (só depois que a primeira foi aceita)
 *   whatsapp-assistido   aviso para a corretora enviar            (não depende do portal nem da API)
 *   emails               alertas de queda do WhatsApp              (não depende de nada disso)
 *
 * Cada fila tem o próprio trabalhador: uma fila parada ou com erro não atrasa as outras nem o aceite.
 * O aceite não passa pelo banco: a oferta expira, então é executado na hora pela sessão (portal.ts).
 * As tarefas sobrevivem a reinicializações; a chave de idempotência impede repetir a mesma etapa.
 */
import { getPrisma } from '../db/client';
import { concluirTarefa, falharTarefa, reservarTarefa, type TarefaReservada } from '../db/repositorio';
import { safeError } from '../lib/redact';
import { AMBIENTE } from '../servidor/ambiente';

export const FILA_WHATSAPP = 'whatsapp';
/** Segunda mensagem do primeiro contato (o link). Separada da anterior para não esperar atrás de outros clientes. */
export const FILA_SEGUNDA = 'whatsapp-segunda';
/** Mensagens que a própria corretora envia, com um toque. Separada da anterior porque funciona sem API e sem as travas dela. */
export const FILA_ASSISTIDO = 'whatsapp-assistido';
/** Avisos por e-mail (Resend). */
export const FILA_EMAILS = 'emails';
export const filaExtracao = (corretorId: string) => `extracao:${corretorId.slice(-12)}`;
export const filaRegistro = (corretorId: string) => `registro:${corretorId.slice(-12)}`;

/** Volta para a fila sem contar como tentativa (ex.: limite diário, automação desligada no momento). */
export class AdiarTarefa extends Error {
  constructor(
    mensagem: string,
    readonly ms: number,
  ) {
    super(mensagem);
  }
}

const trabalhadores = new Set<Trabalhador>();
/** Processa agora em vez de esperar a próxima consulta (só vale para trabalhadores deste processo). */
export function acordarFila(fila: string) {
  for (const t of trabalhadores) if (t.fila === fila) t.acordar();
}

export class Trabalhador {
  private timer: NodeJS.Timeout | null = null;
  private atual: Promise<void> | null = null;
  private denovo = false;
  private parando = false;

  constructor(
    readonly fila: string,
    private readonly processar: (t: TarefaReservada) => Promise<Record<string, unknown> | void>,
    private readonly o: { intervaloMs?: number; leaseSeg?: number } = {},
  ) {}

  iniciar() {
    trabalhadores.add(this);
    this.timer = setInterval(() => this.acordar(), this.o.intervaloMs ?? 10_000);
    this.acordar();
  }

  acordar() {
    if (this.parando) return;
    if (this.atual) {
      this.denovo = true;
      return;
    }
    this.atual = this.esvaziar()
      .catch((e) => console.error(`[fila ${this.fila}]`, safeError(e)))
      .finally(() => {
        this.atual = null;
        if (this.denovo) {
          this.denovo = false;
          this.acordar();
        }
      });
  }

  private async esvaziar() {
    const db = getPrisma();
    while (!this.parando) {
      const t = await reservarTarefa(db, this.fila, AMBIENTE.instancia.slice(0, 120), this.o.leaseSeg ?? 240);
      if (!t) return;
      try {
        await concluirTarefa(db, t.id, (await this.processar(t)) ?? undefined);
      } catch (e) {
        const adiar = e instanceof AdiarTarefa ? e.ms : this.parando ? 0 : null;
        if (adiar === null) await falharTarefa(db, t.id, safeError(e));
        else
          await db.tarefaFila.update({
            where: { id: t.id },
            data: { status: 'PENDENTE', tentativas: { decrement: 1 }, bloqueadaPor: null, bloqueadaAte: null, ultimoErro: safeError(e).slice(0, 500), disponivelEm: new Date(Date.now() + adiar) },
          });
      }
    }
  }

  /** Para de pegar tarefas; a que estiver em andamento é devolvida à fila se falhar por causa da parada. */
  async parar() {
    this.parando = true;
    trabalhadores.delete(this);
    if (this.timer) clearInterval(this.timer);
    await Promise.race([this.atual, new Promise((ok) => setTimeout(ok, 8_000))]);
  }
}
