import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { z } from 'zod';
import { safeError } from '../lib/redact';

/** Erro de negócio com status HTTP. Respostas de erro: { erro, codigo }. */
export class ErroHttp extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly codigo?: string,
  ) {
    super(message);
  }
}

export const naoEncontrado = (o = 'Registro') => new ErroHttp(404, `${o} não encontrado.`, 'NAO_ENCONTRADO');
export const proibido = (m = 'Você não tem permissão para esta ação.') => new ErroHttp(403, m, 'PROIBIDO');
export const invalido = (m: string) => new ErroHttp(400, m, 'INVALIDO');
export const conflito = (m: string, codigo = 'CONFLITO') => new ErroHttp(409, m, codigo);
/** Código mais novo que o banco: falta aplicar uma migration. */
export const bancoDesatualizado = () => new ErroHttp(503, 'O banco de dados ainda não recebeu a atualização desta versão. Peça a quem administra o sistema para aplicá-la.', 'BANCO_DESATUALIZADO');

/** Express 5 já encaminha rejeições de handlers async; o wrapper mantém a tipagem enxuta. */
export const rota = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler => {
  return async (req, res, next) => {
    try {
      const r = await fn(req, res);
      if (!res.headersSent) {
        if (r === undefined) res.status(204).end();
        else res.json(r);
      }
    } catch (e) {
      next(e);
    }
  };
};

export function validar<T extends z.ZodType>(esquema: T, dados: unknown): z.infer<T> {
  const r = esquema.safeParse(dados);
  if (!r.success) {
    const p = r.error.issues[0];
    throw invalido(`Dado inválido${p?.path.length ? ` em "${p.path.join('.')}"` : ''}: ${p?.message ?? 'formato incorreto'}.`);
  }
  return r.data;
}

export function tratadorErros(erro: unknown, _req: Request, res: Response, _next: NextFunction) {
  const codigo = (erro as { code?: string } | null)?.code;
  // P2021: tabela ausente; P2022: coluna ausente.
  const err = codigo === 'P2021' || codigo === 'P2022' ? bancoDesatualizado() : erro;
  if (err instanceof ErroHttp) return res.status(err.status).json({ erro: err.message, codigo: err.codigo });
  const e = err as { type?: string; status?: number; code?: string };
  if (e?.type === 'entity.parse.failed') return res.status(400).json({ erro: 'JSON inválido.', codigo: 'INVALIDO' });
  if (e?.type === 'entity.too.large') return res.status(413).json({ erro: 'Conteúdo muito grande.', codigo: 'GRANDE_DEMAIS' });
  if (e?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ erro: 'Arquivo acima do limite permitido.', codigo: 'GRANDE_DEMAIS' });
  if (e?.code === 'P2002') return res.status(409).json({ erro: 'Já existe um registro com esses dados.', codigo: 'DUPLICADO' });
  if (e?.code === 'P2025') return res.status(404).json({ erro: 'Registro não encontrado.', codigo: 'NAO_ENCONTRADO' });
  console.error('[api] erro inesperado:', safeError(err));
  return res.status(500).json({ erro: 'Erro interno. A equipe técnica pode consultar os logs.', codigo: 'ERRO_INTERNO' });
}
