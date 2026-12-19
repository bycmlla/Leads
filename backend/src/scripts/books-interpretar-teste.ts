/** Ferramenta de desenvolvimento: interpreta UM book já extraído e imprime o resultado. */
import { listarBooks } from '../books/catalogo';
import { extrairBruto } from '../books/extrator';
import { interpretar } from '../books/interpretador';

async function main() {
  const alvo = process.argv[2];
  const book = (await listarBooks()).find((b) => b.arquivo === alvo);
  if (!book) throw new Error('arquivo não encontrado: ' + alvo);
  const r = interpretar(book, await extrairBruto(book));
  const e = r.empreendimento;
  const campo = (c: { valor: unknown; paginas: number[]; confianca: number; conferir: boolean }) =>
    c.valor === null ? '—' : `${JSON.stringify(c.valor)} [p${c.paginas.slice(0, 6).join(',')}] conf=${c.confianca}${c.conferir ? ' ⚠' : ''}`;
  console.log(`== ${r.arquivo.nome} (${r.arquivo.paginas} págs; texto=${r.arquivo.paginasComTexto}, só OCR=${r.arquivo.paginasSomenteOcr})`);
  for (const k of ['nome', 'cidade', 'estado', 'bairro', 'endereco', 'linkOficial', 'previsaoEntrega', 'quantidadeTorres', 'quantidadeUnidades', 'pavimentos'] as const) console.log(`${k.padEnd(18)} ${campo(e[k] as never)}`);
  console.log(`descricao          ${e.descricao.valor ? e.descricao.valor.slice(0, 220) + '…' : '—'}`);
  console.log('TIPOLOGIAS:');
  for (const t of r.tipologias) console.log(`  ${t.rotulo}${t.vagas !== null ? ` · ${t.vagas} vaga(s)` : ''}${t.unidades ? ` · ${t.unidades} unid` : ''} [p${t.paginas.join(',')}] ${t.origem} conf=${t.confianca}${t.conferir ? ' ⚠ ' + t.motivo : ''}\n      «${t.trecho.slice(0, 110)}»`);
  console.log('SEM ASSOCIAÇÃO:', r.metragensSemAssociacao.map((m) => `${m.areaM2}m² p${m.paginas.join(',')}`).join('; ') || '—');
  console.log('ITENS:', r.itens.map((i) => `${i.categoria.slice(0, 4)}:${i.valor}${i.conferir ? '⚠' : ''}[p${i.paginas.slice(0, 3).join(',')}]`).join(' | '));
  console.log('RESUMO:', r.resumoComercial.texto);
  console.log('CURTO :', r.resumoComercial.curto);
  console.log('PENDÊNCIAS:', r.pendencias.length);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
