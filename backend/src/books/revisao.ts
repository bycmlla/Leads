/**
 * Revisão comercial EM MASSA (por empreendimento, não por campo).
 *
 * Exportar: gera data/books/revisao.csv (abre no Excel; separador ";" e UTF-8 com BOM).
 * Aplicar : coluna "decisao" = APROVAR | REJEITAR | (vazio = manter como está).
 *   APROVAR → empreendimento, variações de nome, tipologias e itens SEM pendência viram APROVADO.
 *             Itens marcados "conferir" continuam PENDENTES (a menos que se use --incluir-conferir).
 *   REJEITAR → empreendimento REJEITADO (nunca usado em mensagens).
 */
import fs from 'node:fs';
import path from 'node:path';
import type { PrismaClient } from '../generated/prisma/client';
import { registrarAuditoria } from '../db/repositorio';
import { DATA_DIR } from './catalogo';

export const ARQUIVO_REVISAO = path.join(DATA_DIR, 'revisao.csv');
const COLUNAS = ['slug', 'nome', 'cidade', 'uf', 'bairro', 'tipologias', 'tipologias_conferir', 'itens', 'itens_conferir', 'pendencias', 'resumo_comercial', 'resumo_curto', 'status_atual', 'decisao', 'observacao'];

const csv = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function exportarRevisao(prisma: PrismaClient, somentePendentes = false) {
  const emps = await prisma.empreendimento.findMany({
    where: somentePendentes ? { statusRevisao: 'PENDENTE' } : {},
    include: { tipologias: true, infosComerciais: true },
    orderBy: { nome: 'asc' },
  });
  const linhas = [COLUNAS.join(';')];
  for (const e of emps) {
    const pend = Array.isArray(e.pendencias) ? (e.pendencias as { campo: string; motivo: string }[]) : [];
    linhas.push(
      [
        e.slug ?? e.nomeNormalizado,
        e.nome,
        e.cidade,
        e.estado,
        e.bairro,
        e.tipologias.map((t) => t.rotulo).join(' | '),
        e.tipologias.filter((t) => t.conferir).length,
        e.infosComerciais.length,
        e.infosComerciais.filter((i) => i.conferir).length,
        pend.map((p) => `${p.campo}: ${p.motivo}`).join(' | ').slice(0, 1500),
        e.resumoComercial,
        e.resumoCurto,
        e.statusRevisao,
        '',
        '',
      ]
        .map(csv)
        .join(';'),
    );
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(ARQUIVO_REVISAO, '﻿' + linhas.join('\r\n'), 'utf8');
  return { arquivo: ARQUIVO_REVISAO, total: emps.length };
}

function lerCsv(texto: string): Record<string, string>[] {
  const t = texto.replace(/^﻿/, '');
  const regs: string[][] = [];
  let campo = '';
  let linha: string[] = [];
  let aspas = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (aspas) {
      if (c === '"' && t[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === ';') {
      linha.push(campo);
      campo = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      linha.push(campo);
      regs.push(linha);
      linha = [];
      campo = '';
    } else campo += c;
  }
  if (campo || linha.length) {
    linha.push(campo);
    regs.push(linha);
  }
  const [cab, ...resto] = regs;
  return resto.filter((r) => r.some((x) => x.trim())).map((r) => Object.fromEntries(cab.map((h, i) => [h.trim().toLowerCase(), (r[i] ?? '').trim()])));
}

export interface OpcoesAprovacao {
  revisor: string;
  incluirConferir?: boolean;
}

export async function aprovarEmpreendimento(prisma: PrismaClient, id: string, o: OpcoesAprovacao, observacao?: string) {
  const filtroItens = o.incluirConferir ? {} : { conferir: false };
  return prisma.$transaction(async (tx) => {
    const agora = new Date();
    await tx.empreendimento.update({ where: { id }, data: { statusRevisao: 'APROVADO', revisadoEm: agora, revisadoPor: o.revisor, observacaoRevisao: observacao || null } });
    const al = await tx.aliasEmpreendimento.updateMany({ where: { empreendimentoId: id, statusRevisao: 'PENDENTE' }, data: { statusRevisao: 'APROVADO' } });
    const tp = await tx.tipologia.updateMany({ where: { empreendimentoId: id, statusRevisao: 'PENDENTE', ...filtroItens }, data: { statusRevisao: 'APROVADO' } });
    const it = await tx.infoComercial.updateMany({ where: { empreendimentoId: id, statusRevisao: 'PENDENTE', ...filtroItens }, data: { statusRevisao: 'APROVADO' } });
    await registrarAuditoria(tx, { ator: 'USUARIO', acao: 'empreendimento_aprovado', entidade: 'empreendimento', entidadeId: id, depois: { revisor: o.revisor, aliases: al.count, tipologias: tp.count, itens: it.count, incluirConferir: !!o.incluirConferir }, origem: 'books:aprovar' });
    return { aliases: al.count, tipologias: tp.count, itens: it.count };
  });
}

export async function aplicarRevisao(prisma: PrismaClient, arquivo: string, o: OpcoesAprovacao) {
  const regs = lerCsv(fs.readFileSync(arquivo, 'utf8'));
  const res = { aprovados: 0, rejeitados: 0, mantidos: 0, naoEncontrados: [] as string[], invalidos: [] as string[] };
  for (const r of regs) {
    const decisao = (r.decisao ?? '').toUpperCase();
    if (!decisao) {
      res.mantidos++;
      continue;
    }
    const emp = await prisma.empreendimento.findFirst({ where: { OR: [{ slug: r.slug }, { nomeNormalizado: r.slug }] } });
    if (!emp) {
      res.naoEncontrados.push(r.slug);
      continue;
    }
    if (decisao === 'APROVAR' || decisao === 'APROVADO') {
      await aprovarEmpreendimento(prisma, emp.id, o, r.observacao);
      res.aprovados++;
    } else if (decisao === 'REJEITAR' || decisao === 'REJEITADO') {
      await prisma.empreendimento.update({ where: { id: emp.id }, data: { statusRevisao: 'REJEITADO', revisadoEm: new Date(), revisadoPor: o.revisor, observacaoRevisao: r.observacao || null } });
      await registrarAuditoria(prisma, { ator: 'USUARIO', acao: 'empreendimento_rejeitado', entidade: 'empreendimento', entidadeId: emp.id, depois: { revisor: o.revisor, observacao: r.observacao }, origem: 'books:aprovar' });
      res.rejeitados++;
    } else res.invalidos.push(`${r.slug}: decisão "${r.decisao}" (use APROVAR ou REJEITAR)`);
  }
  return res;
}

/** Aprovação em massa de todos os PENDENTES (exige flag explícita na linha de comando). */
export async function aprovarTodosPendentes(prisma: PrismaClient, o: OpcoesAprovacao) {
  const pend = await prisma.empreendimento.findMany({ where: { statusRevisao: 'PENDENTE' }, select: { id: true } });
  for (const p of pend) await aprovarEmpreendimento(prisma, p.id, o, 'aprovação em massa');
  return pend.length;
}
