/**
 * Cria o primeiro administrador (e, opcionalmente, um corretor). A senha temporária aparece UMA vez.
 *   npm run admin:criar -- --nome "Nome" --email "email"
 *   npm run admin:criar -- --corretor --nome "Nome" --email "email" [--telefone "71…"] [--credencial-env]
 * --credencial-env: o corretor usa link/login/senha do .env no Portal GO.
 */
import 'dotenv/config';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { disconnectPrisma } from '../db/client';
import { safeError } from '../lib/redact';
import { criarAdmin, criarCorretor } from '../servicos/corretores';

async function main() {
  const { values: v } = parseArgs({
    options: { nome: { type: 'string' }, email: { type: 'string' }, telefone: { type: 'string' }, corretor: { type: 'boolean' }, 'credencial-env': { type: 'boolean' } },
  });
  if (!v.nome?.trim() || !z.email().safeParse(v.email?.trim()).success) throw new Error('Informe --nome e um --email válido.');
  const d = { nome: v.nome.trim(), email: v.email!.trim() };
  const senha = v.corretor
    ? (await criarCorretor({ ...d, telefone: v.telefone, credencialRef: v['credencial-env'] ? 'env' : null }, null)).senhaInicial
    : (await criarAdmin(d, null)).senhaInicial;
  console.log(`\n${v.corretor ? 'Corretor' : 'Administrador'} criado: ${d.email}\nSenha temporária: ${senha}\nTroque a senha no primeiro acesso (Meu perfil).`);
}

main()
  .catch((e) => {
    console.error('Erro:', safeError(e));
    process.exitCode = 1;
  })
  .finally(disconnectPrisma);
