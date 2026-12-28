/**
 * A trava que decide se um número pode receber mensagem agora. Vale para todos os provedores e é conferida duas vezes:
 * antes de reservar a mensagem e de novo na saída (baileys/conexao.ts).
 *
 *   Modo de teste (padrão)  nada sai sozinho para clientes: só WHATSAPP_TESTE_NUMERO recebe.
 *   Modo produção           o envio automático chega aos clientes, desde que WHATSAPP_ENVIO_REAL=true no servidor.
 *   Clique de uma pessoa    o botão "Enviar pelo WhatsApp" da ficha vai para o cliente nos dois modos (`porPessoa`).
 *
 * Sem registro, sem a tabela ou com o banco fora do ar = modo de teste.
 */
import { getPrisma } from '../db/client';
import { variantesTelefone } from '../db/normalize';
import { AMBIENTE } from '../servidor/ambiente';
import { tabelasProntas } from './estado';

/** Modo produção ligado desde quando? null = modo de teste. */
export async function producaoDesde(corretorId: string): Promise<Date | null> {
  try {
    if (!(await tabelasProntas())) return null;
    return (await getPrisma().conexaoWhatsapp.findUnique({ where: { corretorId }, select: { producaoDesde: true } }))?.producaoDesde ?? null;
  } catch {
    return null;
  }
}

export function ehNumeroDeTeste(telefone: string): boolean {
  const teste = AMBIENTE.whatsappTesteNumero;
  return !!teste && variantesTelefone(teste).includes(telefone);
}

/** null = pode enviar. Caso contrário, o motivo. */
export async function destinoBloqueado(corretorId: string, telefone: string, o: { simulado?: boolean; porPessoa?: boolean } = {}): Promise<string | null> {
  if (o.porPessoa || ehNumeroDeTeste(telefone)) return null;
  if (!(await producaoDesde(corretorId))) return 'Modo de teste ativo: nenhuma mensagem automática é enviada a clientes.';
  if (!AMBIENTE.whatsappEnvioReal && !o.simulado) return 'Envio real desligado no servidor (WHATSAPP_ENVIO_REAL).';
  return null;
}
