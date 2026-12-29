/**
 * Composição da mensagem inicial ao captar uma oportunidade — SEM IA e SEM envio.
 *
 * Fluxo: nome do empreendimento vindo do portal → correspondência no PostgreSQL →
 *   • EXATA/CONFIRMADA + cadastro APROVADO + resumo curto aprovado ⇒ modelo do empreendimento;
 *   • qualquer outro caso (não encontrado, sugerido, ambíguo, pendente de revisão) ⇒ modelo genérico.
 * Nenhuma informação é inventada: só dados já importados e aprovados comercialmente.
 */
import type { Db } from '../db/repositorio';
import { resolverEmpreendimento, type ResultadoCorrespondencia } from '../empreendimentos/correspondencia';
import { type DefinicaoModelo, MODELO_EMPREENDIMENTO, MODELO_GENERICO, renderizar, validarParametro } from './modelos';

export interface EntradaMensagem {
  nomeCliente: string | null;
  nomeCorretor: string;
  /** Nome do empreendimento como veio do portal (ex.: "Mood BA Sol Bahia"). */
  empreendimentoPortal: string | null;
}

export interface MensagemComposta {
  modelo: DefinicaoModelo;
  parametros: string[];
  texto: string;
  usouEmpreendimento: boolean;
  empreendimentoId: string | null;
  motivo: string;
  correspondencia: ResultadoCorrespondencia | null;
}

/** O que entra no lugar do nome em um template da Meta, que não aceita parâmetro vazio. */
export const SEM_NOME = 'tudo bem';

/** Primeiro nome, sem dados extras; SEM_NOME se ausente. */
export function primeiroNome(nome: string | null): string {
  const p = (nome ?? '').trim().split(/\s+/)[0] ?? '';
  const limpo = p.replace(/[^\p{L}'-]/gu, '');
  if (limpo.length < 2) return SEM_NOME;
  return limpo.charAt(0).toUpperCase() + limpo.slice(1).toLowerCase();
}

function generica(entrada: EntradaMensagem, motivo: string, correspondencia: ResultadoCorrespondencia | null): MensagemComposta {
  const parametros = [primeiroNome(entrada.nomeCliente), entrada.nomeCorretor.trim()];
  return { modelo: MODELO_GENERICO, parametros, texto: renderizar(MODELO_GENERICO, parametros), usouEmpreendimento: false, empreendimentoId: null, motivo, correspondencia };
}

export async function comporMensagemInicial(db: Db, entrada: EntradaMensagem, opcoes: { registrarCorrespondencia?: boolean } = {}): Promise<MensagemComposta> {
  if (validarParametro(entrada.nomeCorretor)) throw new Error('Nome do corretor inválido para o template.');
  if (!entrada.empreendimentoPortal?.trim()) return generica(entrada, 'empreendimento não informado pelo portal', null);

  const corr = await resolverEmpreendimento(db, entrada.empreendimentoPortal, { registrar: opcoes.registrarCorrespondencia ?? true });
  if (!corr.utilizavel || !corr.empreendimentoId) {
    const motivos: Record<string, string> = {
      SEM_CORRESPONDENCIA: 'empreendimento não encontrado no cadastro',
      SUGERIDA: 'correspondência apenas sugerida — aguarda confirmação',
      AMBIGUA: 'nome ambíguo (mais de um cadastro parecido)',
      REJEITADA: 'correspondência rejeitada manualmente',
      EXATA: 'cadastro ainda não aprovado comercialmente',
      CONFIRMADA: 'cadastro ainda não aprovado comercialmente',
    };
    return generica(entrada, motivos[corr.status] ?? 'sem correspondência utilizável', corr);
  }

  const emp = await db.empreendimento.findUnique({ where: { id: corr.empreendimentoId } });
  if (!emp || emp.statusRevisao !== 'APROVADO' || !emp.ativo) return generica(entrada, 'cadastro não aprovado ou inativo', corr);
  const nomeComercial = (emp.nomeComercial ?? emp.nome).trim();
  const resumo = emp.resumoCurto?.trim();
  if (!resumo) return generica(entrada, 'cadastro aprovado sem resumo curto', corr);

  const parametros = [primeiroNome(entrada.nomeCliente), entrada.nomeCorretor.trim(), nomeComercial, resumo];
  const erro = parametros.map(validarParametro).find(Boolean);
  if (erro) return generica(entrada, `parâmetro inválido para o template (${erro})`, corr);
  return {
    modelo: MODELO_EMPREENDIMENTO,
    parametros,
    texto: renderizar(MODELO_EMPREENDIMENTO, parametros),
    usouEmpreendimento: true,
    empreendimentoId: emp.id,
    motivo: `correspondência ${corr.status.toLowerCase()} com cadastro aprovado`,
    correspondencia: corr,
  };
}
