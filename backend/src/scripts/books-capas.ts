/**
 * Usa a capa do book como imagem do empreendimento (cabeçalho do WhatsApp). Sem --aplicar, só lista.
 * Nunca substitui uma imagem já cadastrada. Confira as capas no painel (Empreendimentos) antes de ligar o envio.
 *   npm run books:capas [-- --aplicar]
 */
import fs from 'node:fs';
import path from 'node:path';
import { disconnectPrisma, getPrisma } from '../db/client';
import { PROJECT_ROOT } from '../lib/config';
import { safeError } from '../lib/redact';
import { gravarImagem, imagemDoEmpreendimento } from '../servicos/imagens';

async function main() {
  const aplicar = process.argv.includes('--aplicar');
  const cache = path.join(PROJECT_ROOT, 'data', 'books', 'cache');
  const emps = await getPrisma().empreendimento.findMany({ where: { ativo: true }, select: { id: true, nome: true, books: { where: { vigente: true }, select: { hashArquivo: true }, take: 1 } }, orderBy: { nome: 'asc' } });
  let n = 0;
  for (const e of emps) {
    const hash = e.books[0]?.hashArquivo;
    const pasta = hash ? path.join(cache, hash.slice(0, 20), 'paginas') : null;
    const capa = pasta && fs.existsSync(pasta) ? fs.readdirSync(pasta).filter((f) => /^p0*1\.jpg$/i.test(f)).map((f) => path.join(pasta, f))[0] : undefined;
    const situacao = imagemDoEmpreendimento(e.id) ? 'já tem imagem' : !capa ? 'sem capa extraída' : aplicar ? 'capa gravada' : 'capa disponível';
    if (situacao === 'capa gravada') gravarImagem(e.id, fs.readFileSync(capa!));
    if (situacao.startsWith('capa')) n++;
    console.log(`${situacao.padEnd(18)} ${e.nome}`);
  }
  console.log(aplicar ? `\n${n} imagem(ns) gravada(s).` : `\n${n} disponível(is). Nada foi gravado. Use --aplicar para gravar.`);
}

main()
  .catch((e) => {
    console.error('Erro:', safeError(e));
    process.exitCode = 1;
  })
  .finally(disconnectPrisma);
