/** Leitura do estado gravado da conexão por QR Code/código. Vale para qualquer instância do servidor. */
import { getPrisma } from '../db/client';
import type { ConexaoWhatsapp } from '../generated/prisma/client';

export type EstadoWhatsapp = 'NAO_CONFIGURADO' | 'CONECTADO' | 'RECONECTANDO' | 'DESCONECTADO';

let tabelas: Promise<boolean> | null = null;

/**
 * O banco já recebeu o que o envio pelo WhatsApp usa (as tabelas da conexão e a segunda mensagem)? Perguntar antes evita um erro no terminal a cada consulta.
 * Sem isso o WhatsApp aparece como não configurado e nada é enviado. O "não" vale por 15 s: aplicar a
 * migration com o servidor no ar basta, sem reiniciar.
 */
export function tabelasProntas(): Promise<boolean> {
  tabelas ??= getPrisma()
    .$queryRaw<{ ok: boolean }[]>`SELECT to_regclass('public.conexoes_whatsapp') IS NOT NULL AND to_regclass('public.sessao_whatsapp') IS NOT NULL
      AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mensagens_whatsapp' AND column_name = 'segunda_texto') AS ok`
    .then(([r]) => {
      if (!r.ok) setTimeout(() => (tabelas = null), 15_000).unref();
      return r.ok;
    })
    .catch((e) => {
      tabelas = null;
      throw e;
    });
  return tabelas;
}

/** null = nunca conectou (ou a atualização do banco ainda não foi aplicada). */
export async function lerConexao(corretorId: string): Promise<(Omit<ConexaoWhatsapp, 'estado'> & { estado: EstadoWhatsapp }) | null> {
  if (!(await tabelasProntas())) return null;
  const c = await getPrisma().conexaoWhatsapp.findUnique({ where: { corretorId } });
  if (!c) return null;
  // Quem mantinha a conexão sumiu sem avisar: até outro servidor assumir, não dá para dizer que está conectado.
  const semDono = c.estado === 'CONECTADO' && (!c.leaseAte || c.leaseAte < new Date());
  return { ...c, estado: semDono ? 'RECONECTANDO' : (c.estado as EstadoWhatsapp), motivo: semDono ? 'O servidor está reiniciando.' : c.motivo };
}
