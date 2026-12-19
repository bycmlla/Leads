/**
 * Tempo real para o painel: Server-Sent Events em GET /api/eventos.
 * Cada evento leva o corretorId; a corretora só recebe os dela, o administrador recebe todos.
 * Eventos são avisos de "algo mudou" (o painel recarrega os dados pela API com as permissões normais).
 */
import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { usuarioDe } from './autenticacao';

export interface EventoTempoReal {
  tipo: 'lead' | 'automacao' | 'atividade' | 'notificacao' | 'conexao' | 'empreendimento' | 'books';
  corretorId: string | null;
  titulo?: string;
  mensagem?: string;
}

const barramento = new EventEmitter();
barramento.setMaxListeners(500);

export function publicar(e: EventoTempoReal) {
  barramento.emit('evento', e);
}

let conexoes = 0;
export const conexoesTempoReal = () => conexoes;

export function assinarSse(req: Request, res: Response) {
  const u = usuarioDe(req);
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': conectado\n\n');
  conexoes++;
  const ouvir = (e: EventoTempoReal) => {
    if (u.papel !== 'ADMIN' && e.corretorId !== u.corretorId) return;
    res.write(`data: ${JSON.stringify(e)}\n\n`);
  };
  barramento.on('evento', ouvir);
  // Comentário periódico mantém a conexão viva através de proxies (Render encerra conexões ociosas).
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => {
    conexoes--;
    clearInterval(ping);
    barramento.off('evento', ouvir);
  });
}
