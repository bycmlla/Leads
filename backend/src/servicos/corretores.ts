/** Cadastro de corretores e usuários do painel (somente administradores). */
import { garantirAutomacoes, gerenciador } from '../automacao/manager';
import { getPrisma } from '../db/client';
import { normalizarNome, normalizarTelefone } from '../db/normalize';
import type { StatusCorretor } from '../generated/prisma/enums';
import { AMBIENTE } from '../servidor/ambiente';
import { limparCacheUsuario } from '../servidor/autenticacao';
import { gerarSenhaTemporaria, hashSenha } from '../servidor/cripto';
import { conflito, invalido, naoEncontrado } from '../servidor/http';
import { registrarAlteracao } from './atividades';
import { criarHorariosPadrao, garantirConfiguracao } from './horarios';
import { criarModelosPadrao } from './mensagens';
import { contadorLeadsDesde, situacaoAtendimento } from './painel';
import { diaLocal, inicioDoDia } from './tempo';

type Ator = { id: string; nome: string };
export const emailNormal = (e: string) => e.trim().toLowerCase();

const INCLUIR = { acessos: { where: { usuario: { papel: 'CORRETOR' as const } }, include: { usuario: true }, orderBy: { criadoEm: 'asc' as const }, take: 1 }, estadoRobo: true };

async function resumos(where: { id?: string } = {}) {
  const db = getPrisma();
  const cs = await db.corretor.findMany({ where, include: INCLUIR, orderBy: { nome: 'asc' } });
  return Promise.all(
    cs.map(async (c) => {
      const hoje = diaLocal(new Date(), c.fusoHorario);
      const u = c.acessos[0]?.usuario;
      const zeradoEm = await contadorLeadsDesde(c.id);
      const inicioHoje = inicioDoDia(hoje, c.fusoHorario);
      const [s, leadsHoje, leadsMes, errosAbertos] = await Promise.all([
        situacaoAtendimento(c.id),
        db.lead.count({ where: { corretorId: c.id, detectadoEm: { gte: zeradoEm && zeradoEm > inicioHoje ? zeradoEm : inicioHoje } } }),
        db.lead.count({ where: { corretorId: c.id, detectadoEm: { gte: inicioDoDia(`${hoje.slice(0, 7)}-01`, c.fusoHorario) } } }),
        db.ocorrencia.count({ where: { corretorId: c.id, resolvidaEm: null, severidade: { in: ['ERRO', 'CRITICO'] } } }),
      ]);
      return {
        id: c.id,
        nome: c.nome,
        email: u?.email ?? null,
        telefone: u?.telefone ?? c.telefoneWhatsapp,
        status: c.status,
        situacao: s.situacao,
        leadsHoje,
        leadsMes,
        ultimoHeartbeatEm: c.estadoRobo?.ultimoHeartbeatEm?.toISOString() ?? null,
        errosAbertos,
        criadoEm: c.criadoEm.toISOString(),
      };
    }),
  );
}

export const listarCorretores = () => resumos();
const umCorretor = async (id: string) => {
  const [r] = await resumos({ id });
  if (!r) throw naoEncontrado('Corretor');
  return r;
};

async function exigirEmailLivre(email: string, exceto?: string) {
  const u = await getPrisma().usuario.findUnique({ where: { email }, select: { id: true } });
  if (u && u.id !== exceto) throw conflito('Já existe um usuário com este e-mail.', 'DUPLICADO');
}

const telefoneValido = (t: string | null | undefined) => {
  if (!t?.trim()) return null;
  const n = normalizarTelefone(t);
  if (!n) throw invalido('Telefone inválido. Informe DDD e número.');
  return n;
};

/** Corretor novo nasce com TODAS as automações desligadas e a operação pausada. */
export async function criarCorretor(d: { nome: string; email: string; telefone?: string | null; credencialRef?: string | null }, usuario: Ator | null) {
  const db = getPrisma();
  const email = emailNormal(d.email);
  const telefone = telefoneValido(d.telefone);
  await exigirEmailLivre(email);
  const senhaInicial = gerarSenhaTemporaria();
  const senhaHash = await hashSenha(senhaInicial);
  const base = normalizarNome(d.nome).replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 50) || 'corretor';
  let slug = base;
  for (let i = 2; await db.corretor.findUnique({ where: { slug }, select: { id: true } }); i++) slug = `${base}-${i}`;
  const id = await db.$transaction(
    async (tx) => {
      const c = await tx.corretor.create({ data: { nome: d.nome, slug, telefoneWhatsapp: telefone, fusoHorario: AMBIENTE.fusoPadrao, credencialRef: d.credencialRef ?? null } });
      const u = await tx.usuario.create({ data: { nome: d.nome, email, telefone, papel: 'CORRETOR', senhaHash } });
      await tx.acessoCorretor.create({ data: { usuarioId: u.id, corretorId: c.id, papel: 'CORRETOR' } });
      await garantirConfiguracao(tx, c.id);
      await criarModelosPadrao(tx, c.id);
      await criarHorariosPadrao(tx, c.id, AMBIENTE.fusoPadrao);
      return c.id;
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
  await garantirAutomacoes(id);
  if (usuario) await registrarAlteracao({ usuario, corretorId: id, acao: 'corretor_criado', entidade: 'corretor', entidadeId: id, titulo: 'Corretor cadastrado', descricao: d.nome, depois: { nome: d.nome, email } });
  return { corretor: await umCorretor(id), senhaInicial };
}

export async function atualizarCorretor(id: string, d: { nome?: string; email?: string; telefone?: string | null; status?: StatusCorretor }, usuario: Ator) {
  const db = getPrisma();
  const c = await db.corretor.findUnique({ where: { id }, include: INCLUIR });
  if (!c) throw naoEncontrado('Corretor');
  const u = c.acessos[0]?.usuario;
  const email = d.email ? emailNormal(d.email) : undefined;
  if (email) await exigirEmailLivre(email, u?.id);
  const telefone = d.telefone === undefined ? undefined : telefoneValido(d.telefone);
  await db.$transaction(async (tx) => {
    await tx.corretor.update({ where: { id }, data: { nome: d.nome, status: d.status, telefoneWhatsapp: telefone } });
    // INATIVO bloqueia o acesso ao painel; voltar a ATIVO/PAUSADO libera.
    if (u) await tx.usuario.update({ where: { id: u.id }, data: { nome: d.nome, email, telefone, ...(d.status ? { ativo: d.status !== 'INATIVO' } : {}) } });
  });
  if (u) limparCacheUsuario(u.id);
  await registrarAlteracao({
    usuario,
    corretorId: id,
    acao: 'corretor_atualizado',
    entidade: 'corretor',
    entidadeId: id,
    titulo: 'Dados do corretor atualizados',
    antes: { nome: c.nome, email: u?.email, telefone: u?.telefone, status: c.status },
    depois: { nome: d.nome, email, telefone, status: d.status },
  });
  if (d.status && d.status !== 'ATIVO') await gerenciador.pararAgora(id, `Corretor marcado como ${d.status.toLowerCase()}`);
  else gerenciador.cutucar();
  return umCorretor(id);
}

async function trocarSenha(usuarioId: string) {
  const senha = gerarSenhaTemporaria();
  // tokenVersao++ invalida as sessões abertas com a senha anterior.
  await getPrisma().usuario.update({ where: { id: usuarioId }, data: { senhaHash: await hashSenha(senha), tokenVersao: { increment: 1 } } });
  limparCacheUsuario(usuarioId);
  return senha;
}

export async function redefinirSenha(corretorId: string, usuario: Ator) {
  const a = await getPrisma().acessoCorretor.findFirst({ where: { corretorId, usuario: { papel: 'CORRETOR' } }, orderBy: { criadoEm: 'asc' } });
  if (!a) throw naoEncontrado('Usuário do corretor');
  const senhaTemporaria = await trocarSenha(a.usuarioId);
  await registrarAlteracao({ usuario, corretorId, acao: 'senha_redefinida', entidade: 'usuario', entidadeId: a.usuarioId, titulo: 'Senha do corretor redefinida' });
  return { senhaTemporaria };
}

// ----------------------------------------------------------------------------- usuários

export async function listarUsuarios() {
  const us = await getPrisma().usuario.findMany({ where: { papel: { in: ['ADMIN', 'CORRETOR'] } }, include: { acessos: { include: { corretor: { select: { nome: true } } }, take: 1 } }, orderBy: [{ papel: 'asc' }, { nome: 'asc' }] });
  return us.map((u) => ({ id: u.id, nome: u.nome, email: u.email, papel: u.papel, ativo: u.ativo, corretorNome: u.acessos[0]?.corretor.nome ?? null, ultimoAcessoEm: u.ultimoAcessoEm?.toISOString() ?? null }));
}

export async function criarAdmin(d: { nome: string; email: string }, usuario: Ator | null) {
  const email = emailNormal(d.email);
  await exigirEmailLivre(email);
  const senhaInicial = gerarSenhaTemporaria();
  const u = await getPrisma().usuario.create({ data: { nome: d.nome, email, papel: 'ADMIN', senhaHash: await hashSenha(senhaInicial) } });
  if (usuario) await registrarAlteracao({ usuario, corretorId: null, acao: 'admin_criado', entidade: 'usuario', entidadeId: u.id, titulo: 'Administrador cadastrado', descricao: d.nome, depois: { nome: d.nome, email } });
  return { usuario: (await listarUsuarios()).find((x) => x.id === u.id)!, senhaInicial };
}

export async function alternarUsuario(id: string, ativo: boolean, usuario: Ator) {
  if (id === usuario.id && !ativo) throw invalido('Você não pode desativar o próprio acesso.');
  const u = await getPrisma().usuario.update({ where: { id }, data: { ativo, ...(ativo ? {} : { tokenVersao: { increment: 1 } }) } });
  limparCacheUsuario(id);
  await registrarAlteracao({ usuario, corretorId: null, acao: ativo ? 'usuario_ativado' : 'usuario_desativado', entidade: 'usuario', entidadeId: id, titulo: ativo ? 'Acesso liberado' : 'Acesso bloqueado', descricao: u.nome });
  return (await listarUsuarios()).find((x) => x.id === id);
}
