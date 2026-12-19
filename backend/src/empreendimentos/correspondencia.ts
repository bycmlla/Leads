/**
 * Correspondência entre o nome de empreendimento vindo do portal GO e o cadastro.
 *
 * Regras (nunca associa empreendimentos diferentes por engano):
 *  • EXATA      — texto normalizado (minúsculas, sem acentos/pontuação/espaços extras) igual ao nome ou a uma
 *                 variação APROVADA de um empreendimento APROVADO. Pode ser usada automaticamente.
 *                 Também é EXATA quando a única diferença é a sigla do estado ou um termo genérico
 *                 ("Mood BA Sol Bahia" = "Mood Sol Bahia"), desde que só UM cadastro tenha esse nome e a
 *                 sigla não contradiga o estado cadastrado.
 *  • SUGERIDA   — parecido com UM único cadastro (ex.: "Mood Sol" × "Mood Sol Bahia"). Aguarda confirmação.
 *  • AMBIGUA    — parecido com mais de um cadastro. Nunca associa.
 *  • SEM_CORRESPONDENCIA — nada parecido.
 *  • CONFIRMADA / REJEITADA — decisão manual (preservada nas próximas ocorrências).
 */
import { normalizarNome } from '../db/normalize';
import type { Db } from '../db/repositorio';
import type { StatusCorrespondencia } from '../generated/prisma/enums';

const UFS = new Set('ac al ap am ba ce df es go ma mt ms mg pa pb pr pe pi rj rn rs ro rr sc sp se to'.split(' '));
const GENERICOS = new Set(['book', 'residencial', 'residence', 'edificio', 'ed', 'condominio', 'empreendimento', 'the', 'de', 'da', 'do', 'das', 'dos', 'e', 'by']);

/** Normalização agressiva só para comparar (remove UF e termos genéricos). */
export function chaveComparacao(nome: string): string {
  const tokens = normalizarNome(nome).split(' ').filter(Boolean);
  const filtrados = tokens.filter((t) => !UFS.has(t) && !GENERICOS.has(t));
  return (filtrados.length ? filtrados : tokens).join(' ');
}

/** Siglas de estado presentes no nome (ex.: "Mood BA Sol Bahia" → ["ba"]). */
const siglasUf = (nome: string) => normalizarNome(nome).split(' ').filter((t) => UFS.has(t) && !GENERICOS.has(t));

/** Similaridade 0–1: Dice de tokens + bônus quando um nome contém todos os tokens do outro. */
export function similaridade(a: string, b: string): number {
  const ta = new Set(chaveComparacao(a).split(' ').filter(Boolean));
  const tb = new Set(chaveComparacao(b).split(' ').filter(Boolean));
  if (!ta.size || !tb.size) return 0;
  const inter = [...ta].filter((t) => tb.has(t)).length;
  const dice = (2 * inter) / (ta.size + tb.size);
  const contido = inter === Math.min(ta.size, tb.size) && Math.min(ta.size, tb.size) >= 2;
  return Math.min(1, Math.round((contido ? Math.max(dice, 0.85) : dice) * 1000) / 1000);
}

export const LIMIAR_SUGESTAO = 0.75;
export const MARGEM_MINIMA = 0.15;

export interface Candidato {
  empreendimentoId: string;
  nome: string;
  pontuacao: number;
  motivo: string;
}

export interface ResultadoCorrespondencia {
  status: StatusCorrespondencia;
  empreendimentoId: string | null;
  /** true só para EXATA/CONFIRMADA de empreendimento APROVADO e ativo. */
  utilizavel: boolean;
  candidatos: Candidato[];
  textoNormalizado: string;
}

/**
 * Avalia o texto do portal contra o cadastro e registra/atualiza em correspondencias_portal.
 * Decisões manuais (CONFIRMADA/REJEITADA) são preservadas.
 */
export async function resolverEmpreendimento(db: Db, textoPortal: string, opcoes: { registrar?: boolean } = {}): Promise<ResultadoCorrespondencia> {
  const registrar = opcoes.registrar ?? true;
  const textoNormalizado = normalizarNome(textoPortal);
  if (!textoNormalizado) return { status: 'SEM_CORRESPONDENCIA', empreendimentoId: null, utilizavel: false, candidatos: [], textoNormalizado };

  const existente = await db.correspondenciaPortal.findUnique({ where: { textoNormalizado }, include: { empreendimento: true } });
  if (existente && (existente.status === 'CONFIRMADA' || existente.status === 'REJEITADA')) {
    if (registrar) await db.correspondenciaPortal.update({ where: { id: existente.id }, data: { ocorrencias: { increment: 1 }, ultimaVezEm: new Date() } });
    const ok = existente.status === 'CONFIRMADA' && !!existente.empreendimento && existente.empreendimento.ativo && existente.empreendimento.statusRevisao === 'APROVADO';
    return { status: existente.status, empreendimentoId: existente.empreendimentoId, utilizavel: ok, candidatos: (existente.candidatos as unknown as Candidato[]) ?? [], textoNormalizado };
  }

  const empreendimentos = await db.empreendimento.findMany({
    where: { ativo: true, statusRevisao: { not: 'REJEITADO' } },
    select: { id: true, nome: true, nomeNormalizado: true, estado: true, statusRevisao: true, aliases: { select: { alias: true, aliasNormalizado: true, statusRevisao: true } } },
  });

  let status: StatusCorrespondencia = 'SEM_CORRESPONDENCIA';
  let empreendimentoId: string | null = null;
  let utilizavel = false;
  const candidatos: Candidato[] = [];

  // 1) Igualdade exata (nome ou variação)
  const exatos = empreendimentos.filter((e) => e.nomeNormalizado === textoNormalizado || e.aliases.some((a) => a.aliasNormalizado === textoNormalizado));
  // 1b) Mesmo nome a menos da sigla do estado/termo genérico. Exige cadastro único, aprovado e sem contradição de UF.
  const chave = chaveComparacao(textoPortal);
  const mesmos = empreendimentos.filter((e) => [e.nome, ...e.aliases.filter((a) => a.statusRevisao === 'APROVADO').map((a) => a.alias)].some((n) => chaveComparacao(n) === chave));
  const ufs = siglasUf(textoPortal);
  const unico = mesmos.length === 1 ? mesmos[0] : null;
  const igualSemUf = unico && unico.statusRevisao === 'APROVADO' && (!ufs.length || !unico.estado || ufs.includes(unico.estado.toLowerCase())) ? unico : null;
  if (exatos.length === 1) {
    const e = exatos[0];
    const aliasAprovado = e.nomeNormalizado === textoNormalizado || e.aliases.some((a) => a.aliasNormalizado === textoNormalizado && a.statusRevisao === 'APROVADO');
    empreendimentoId = e.id;
    candidatos.push({ empreendimentoId: e.id, nome: e.nome, pontuacao: 1, motivo: 'nome/variação idêntico após normalização' });
    if (aliasAprovado && e.statusRevisao === 'APROVADO') {
      status = 'EXATA';
      utilizavel = true;
    } else {
      status = 'SUGERIDA';
      candidatos[0].motivo += e.statusRevisao !== 'APROVADO' ? ' (cadastro ainda não aprovado)' : ' (variação ainda não aprovada)';
    }
  } else if (!exatos.length && igualSemUf) {
    status = 'EXATA';
    utilizavel = true;
    empreendimentoId = igualSemUf.id;
    candidatos.push({ empreendimentoId: igualSemUf.id, nome: igualSemUf.nome, pontuacao: 1, motivo: 'mesmo nome, diferindo só pela sigla do estado ou termo genérico' });
  } else if (exatos.length > 1) {
    status = 'AMBIGUA';
    for (const e of exatos) candidatos.push({ empreendimentoId: e.id, nome: e.nome, pontuacao: 1, motivo: 'nome idêntico em mais de um cadastro' });
  } else {
    // 2) Semelhança (nunca associa sozinho)
    const pontuados = empreendimentos
      .map((e) => {
        const nomes = [e.nome, ...e.aliases.map((a) => a.alias)];
        const melhor = Math.max(...nomes.map((n) => similaridade(textoPortal, n)));
        const iguaisSemGenericos = nomes.some((n) => chaveComparacao(n) === chaveComparacao(textoPortal));
        return { e, pontuacao: iguaisSemGenericos ? Math.max(melhor, 0.95) : melhor, iguaisSemGenericos };
      })
      .filter((x) => x.pontuacao >= 0.5)
      .sort((a, b) => b.pontuacao - a.pontuacao)
      .slice(0, 5);
    for (const p of pontuados) {
      candidatos.push({
        empreendimentoId: p.e.id,
        nome: p.e.nome,
        pontuacao: p.pontuacao,
        motivo: p.iguaisSemGenericos ? 'igual após remover UF/termos genéricos' : 'nomes parecidos',
      });
    }
    const [top, seg] = pontuados;
    if (top && top.pontuacao >= LIMIAR_SUGESTAO) {
      if (!seg || top.pontuacao - seg.pontuacao >= MARGEM_MINIMA) {
        status = 'SUGERIDA';
        empreendimentoId = top.e.id;
      } else {
        status = 'AMBIGUA';
      }
    }
  }

  if (registrar) {
    const dados = {
      status,
      empreendimentoId,
      pontuacao: candidatos[0]?.pontuacao ?? null,
      candidatos: candidatos as unknown as object,
      ultimaVezEm: new Date(),
    };
    await db.correspondenciaPortal.upsert({
      where: { textoNormalizado },
      create: { textoPortal: textoPortal.trim().slice(0, 200), textoNormalizado, ...dados },
      update: { ...dados, ocorrencias: { increment: 1 } },
    });
  }
  return { status, empreendimentoId, utilizavel, candidatos, textoNormalizado };
}

/** Confirma manualmente: registra a correspondência e cria a variação APROVADA (origem PORTAL). */
export async function confirmarCorrespondencia(db: Db, textoPortal: string, empreendimentoId: string, quem: string) {
  const textoNormalizado = normalizarNome(textoPortal);
  const conflito = await db.aliasEmpreendimento.findUnique({ where: { aliasNormalizado: textoNormalizado } });
  if (conflito && conflito.empreendimentoId !== empreendimentoId) {
    throw new Error('Esta variação de nome já pertence a outro empreendimento. Remova-a de lá antes de confirmar.');
  }
  await db.aliasEmpreendimento.upsert({
    where: { aliasNormalizado: textoNormalizado },
    create: { empreendimentoId, alias: textoPortal.trim().slice(0, 200), aliasNormalizado: textoNormalizado, chaveComparacao: chaveComparacao(textoPortal), origem: 'PORTAL', statusRevisao: 'APROVADO' },
    update: { statusRevisao: 'APROVADO' },
  });
  return db.correspondenciaPortal.upsert({
    where: { textoNormalizado },
    create: { textoPortal: textoPortal.trim().slice(0, 200), textoNormalizado, empreendimentoId, status: 'CONFIRMADA', confirmadoEm: new Date(), confirmadoPor: quem },
    update: { empreendimentoId, status: 'CONFIRMADA', confirmadoEm: new Date(), confirmadoPor: quem },
  });
}

export async function rejeitarCorrespondencia(db: Db, textoPortal: string, quem: string) {
  const textoNormalizado = normalizarNome(textoPortal);
  return db.correspondenciaPortal.upsert({
    where: { textoNormalizado },
    create: { textoPortal: textoPortal.trim().slice(0, 200), textoNormalizado, status: 'REJEITADA', confirmadoEm: new Date(), confirmadoPor: quem },
    update: { status: 'REJEITADA', empreendimentoId: null, confirmadoEm: new Date(), confirmadoPor: quem },
  });
}
