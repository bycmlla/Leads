import type { Papel } from '@/types';

/** Volta para a tela que pediu o login (ex.: o botão do e-mail de alerta), se ela for do mesmo perfil. */
export function destinoAposEntrar(papel: Papel, state: unknown): string {
  const de = (state as { de?: unknown } | null)?.de;
  const inicio = papel === 'ADMIN' ? '/admin' : '/';
  if (typeof de !== 'string' || !/^\/(?!\/)/.test(de) || /^\/(admin\/)?login\b/.test(de)) return inicio;
  return /^\/(admin|ver-como)(\/|\?|$)/.test(de) === (papel === 'ADMIN') ? de : inicio;
}
