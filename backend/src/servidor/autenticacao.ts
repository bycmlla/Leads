/**
 * Autenticação (JWT HS256 Bearer) e controle de acesso por papel — verificado SEMPRE no backend.
 *
 *  • ADMIN: acessa todos os corretores; rotas de corretor exigem `corretorId` explícito.
 *  • CORRETOR: acessa apenas o próprio corretor (vínculo em acessos_corretor). Qualquer tentativa de
 *    informar outro corretorId resulta em 403 — esconder botões no frontend não é a proteção.
 */
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import { getPrisma } from '../db/client';
import { AMBIENTE } from './ambiente';
import { ErroHttp, proibido } from './http';

export type Papel = 'ADMIN' | 'CORRETOR';

export interface UsuarioSessao {
  id: string;
  nome: string;
  email: string;
  papel: Papel;
  telefone: string | null;
  corretorId: string | null;
  corretorNome: string | null;
  fusoHorario: string;
  tokenVersao: number;
}

declare module 'express-serve-static-core' {
  interface Request {
    usuario?: UsuarioSessao;
  }
}

export async function emitirToken(u: { id: string; tokenVersao: number }): Promise<string> {
  return new SignJWT({ v: u.tokenVersao })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(u.id)
    .setIssuedAt()
    .setIssuer('dione-crm')
    .setExpirationTime(`${AMBIENTE.jwtValidadeHoras}h`)
    .sign(AMBIENTE.jwtSegredo);
}

const cache = new Map<string, { u: UsuarioSessao | null; ate: number }>();
export const limparCacheUsuario = (id?: string) => (id ? cache.delete(id) : cache.clear());

/** Carrega o usuário com o corretor vinculado. Papéis legados (GESTOR/OPERADOR) não acessam o painel. */
export async function carregarUsuario(id: string): Promise<UsuarioSessao | null> {
  const c = cache.get(id);
  if (c && c.ate > Date.now()) return c.u;
  const db = getPrisma();
  const u = await db.usuario.findUnique({
    where: { id },
    include: { acessos: { include: { corretor: { select: { id: true, nome: true, fusoHorario: true } } }, take: 1, orderBy: { criadoEm: 'asc' } } },
  });
  let r: UsuarioSessao | null = null;
  if (u && u.ativo && (u.papel === 'ADMIN' || u.papel === 'CORRETOR')) {
    const corretor = u.papel === 'CORRETOR' ? (u.acessos[0]?.corretor ?? null) : null;
    if (u.papel === 'ADMIN' || corretor) {
      r = {
        id: u.id,
        nome: u.nome,
        email: u.email,
        papel: u.papel,
        telefone: u.telefone,
        corretorId: corretor?.id ?? null,
        corretorNome: corretor?.nome ?? null,
        fusoHorario: corretor?.fusoHorario ?? AMBIENTE.fusoPadrao,
        tokenVersao: u.tokenVersao,
      };
    }
  }
  cache.set(id, { u: r, ate: Date.now() + 10_000 });
  return r;
}

async function usuarioDoToken(token: string): Promise<UsuarioSessao> {
  let sub: string | undefined;
  let versao: unknown;
  try {
    const { payload } = await jwtVerify(token, AMBIENTE.jwtSegredo, { issuer: 'dione-crm', algorithms: ['HS256'] });
    sub = payload.sub;
    versao = payload.v;
  } catch {
    throw new ErroHttp(401, 'Sua sessão expirou. Entre novamente.', 'NAO_AUTENTICADO');
  }
  const u = sub ? await carregarUsuario(sub) : null;
  if (!u || u.tokenVersao !== versao) throw new ErroHttp(401, 'Sua sessão não é mais válida. Entre novamente.', 'NAO_AUTENTICADO');
  return u;
}

export const autenticar: RequestHandler = async (req: Request, _res: Response, next: NextFunction) => {
  try {
    const h = req.headers.authorization ?? '';
    const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
    if (!token) throw new ErroHttp(401, 'Entre para continuar.', 'NAO_AUTENTICADO');
    req.usuario = await usuarioDoToken(token);
    next();
  } catch (e) {
    next(e);
  }
};

export const exigirAdmin: RequestHandler = (req, _res, next) => {
  if (req.usuario?.papel !== 'ADMIN') return next(proibido('Ação disponível apenas para administradores.'));
  next();
};

export function usuarioDe(req: Request): UsuarioSessao {
  if (!req.usuario) throw new ErroHttp(401, 'Entre para continuar.', 'NAO_AUTENTICADO');
  return req.usuario;
}

/**
 * Corretor sobre o qual a requisição opera.
 *  • CORRETOR → o próprio; se informar outro id, 403.
 *  • ADMIN → o informado (obrigatório) e existente.
 */
export async function corretorDoEscopo(req: Request, informado?: unknown): Promise<string> {
  const u = usuarioDe(req);
  const id = typeof informado === 'string' && informado.trim() ? informado.trim() : undefined;
  if (u.papel === 'CORRETOR') {
    if (id && id !== u.corretorId) throw proibido('Você só pode acessar os seus próprios dados.');
    return u.corretorId!;
  }
  if (!id) throw new ErroHttp(400, 'Selecione um corretor.', 'CORRETOR_OBRIGATORIO');
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ErroHttp(400, 'Corretor inválido.', 'INVALIDO');
  const existe = await getPrisma().corretor.findUnique({ where: { id }, select: { id: true } });
  if (!existe) throw new ErroHttp(404, 'Corretor não encontrado.', 'NAO_ENCONTRADO');
  return id;
}

/** Para listagens: admin sem corretorId vê todos (undefined); corretor sempre o próprio. */
export async function corretorOpcional(req: Request, informado?: unknown): Promise<string | undefined> {
  const u = usuarioDe(req);
  if (u.papel === 'CORRETOR') return corretorDoEscopo(req, informado);
  return typeof informado === 'string' && informado ? corretorDoEscopo(req, informado) : undefined;
}

/** Garante que um registro pertence ao escopo do usuário (corretor só os próprios). */
export function exigirMesmoCorretor(req: Request, corretorIdDoRegistro: string | null) {
  const u = usuarioDe(req);
  if (u.papel === 'ADMIN') return;
  if (corretorIdDoRegistro !== u.corretorId) throw new ErroHttp(404, 'Registro não encontrado.', 'NAO_ENCONTRADO');
}
