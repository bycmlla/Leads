/**
 * Sessão do WhatsApp de cada corretora no PostgreSQL (sessao_whatsapp): sobrevive a reinícios e deploys sem disco.
 *
 *  • Cada valor é cifrado com AES-256-GCM (APP_ENCRYPTION_KEY) e amarrado ao corretor e à chave: uma linha copiada
 *    para outra corretora não abre.
 *  • O nome da chave guarda só um código (HMAC) do contato, nunca o telefone.
 *  • Sessão que não abre com a chave atual NUNCA é apagada: provavelmente é este servidor que está com a chave errada.
 */
import crypto from 'node:crypto';
import { getPrisma } from '../../db/client';
import { AMBIENTE } from '../../servidor/ambiente';

export class ChaveDeCifraDiferente extends Error {
  constructor() {
    super('A sessão do WhatsApp foi salva com outra APP_ENCRYPTION_KEY. Use a mesma chave neste servidor ou conecte de novo.');
  }
}

export interface Armazem {
  /** Devolve só o que existe, com os ids informados. */
  ler(tipo: string, ids: string[]): Promise<Map<string, string>>;
  /** null apaga. Tudo em uma transação: a sessão nunca fica pela metade. */
  gravar(itens: { tipo: string; id: string; valor: string | null }[]): Promise<void>;
}

const chaveDe = (tipo: string, id: string) => (id ? `${tipo}:${crypto.createHmac('sha256', AMBIENTE.chaveCifra).update(`sessao-whatsapp:${tipo}:${id}`).digest('base64url').slice(0, 32)}` : tipo);

function cifrarValor(texto: string, contexto: string): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', AMBIENTE.chaveCifra, iv);
  c.setAAD(Buffer.from(contexto));
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), dados]);
}

function decifrarValor(valor: Uint8Array, contexto: string): string {
  const b = Buffer.from(valor);
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', AMBIENTE.chaveCifra, b.subarray(0, 12));
    d.setAAD(Buffer.from(contexto));
    d.setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
  } catch {
    throw new ChaveDeCifraDiferente();
  }
}

const contexto = (corretorId: string, chave: string) => `${corretorId}:wa:${chave}`;
/** As chaves iniciais chegam às centenas de uma vez. */
const BLOCO = 400;

export function abrirArmazem(corretorId: string): Armazem {
  return {
    async ler(tipo, ids) {
      const por = new Map(ids.map((id) => [chaveDe(tipo, id), id]));
      const linhas = await getPrisma().sessaoWhatsapp.findMany({ where: { corretorId, chave: { in: [...por.keys()] } }, select: { chave: true, valor: true } });
      return new Map(linhas.map((l) => [por.get(l.chave)!, decifrarValor(l.valor, contexto(corretorId, l.chave))]));
    },
    async gravar(itens) {
      if (!itens.length) return;
      // A última escrita de cada chave vale (o INSERT não aceita a mesma chave duas vezes no mesmo comando).
      const finais = new Map(itens.map((i) => [chaveDe(i.tipo, i.id), i.valor]));
      const apagar = [...finais].filter(([, v]) => v === null).map(([k]) => k);
      const novos = [...finais].filter((x): x is [string, string] => x[1] !== null);
      await getPrisma().$transaction(async (tx) => {
        if (apagar.length) await tx.sessaoWhatsapp.deleteMany({ where: { corretorId, chave: { in: apagar } } });
        for (let i = 0; i < novos.length; i += BLOCO) {
          const parte = novos.slice(i, i + BLOCO);
          const chaves = parte.map(([k]) => k);
          const valores = parte.map(([k, v]) => cifrarValor(v, contexto(corretorId, k)).toString('base64'));
          await tx.$executeRaw`
            INSERT INTO "sessao_whatsapp" ("corretor_id", "chave", "valor", "atualizado_em")
            SELECT ${corretorId}::uuid, x."chave", decode(x."valor", 'base64'), now()
            FROM unnest(${chaves}::text[], ${valores}::text[]) AS x("chave", "valor")
            ON CONFLICT ("corretor_id", "chave") DO UPDATE SET "valor" = EXCLUDED."valor", "atualizado_em" = now()`;
        }
      });
    },
  };
}

/** Existe uma sessão pareada guardada e ela abre com a chave deste servidor? */
export async function sessaoSalva(corretorId: string): Promise<boolean> {
  return (await abrirArmazem(corretorId).ler('creds', [''])).size > 0;
}

export async function apagarSessao(corretorId: string) {
  await getPrisma().sessaoWhatsapp.deleteMany({ where: { corretorId } });
}

/** Cópias das mensagens enviadas (para o WhatsApp pedir de novo se o celular do cliente não conseguir abrir). */
export const ENVIADA = 'enviada';
export async function apagarEnviadasAntigas(dias = 3) {
  await getPrisma().sessaoWhatsapp.deleteMany({ where: { chave: { startsWith: `${ENVIADA}:` }, atualizadoEm: { lt: new Date(Date.now() - dias * 86_400_000) } } });
}
