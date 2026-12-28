/**
 * Leitura da visão "Oportunidades perdidas" do Portal GO, onde ficam os leads descartados e o motivo.
 * Somente leitura: troca a visão da lista e lê a tabela, como uma pessoa faria.
 * Conferido no portal real em 25/12/2026: 10 linhas por página, da alteração mais recente para a mais antiga.
 */
import type { Page } from 'playwright';
import { parseDataHoraPortal } from '../lib/time';
import type { DescartePortal } from '../servicos/descartes';

const MAX_PAGINAS = 5;

/**
 * Com `/oportunidades/` já aberta na aba. `gravar` recebe cada página e diz se havia novidade: só então a página
 * seguinte é lida. No dia a dia, basta a primeira.
 * Devolve false se a lista não tem essa visão.
 */
export async function lerDescartes(aba: Page, gravar: (pagina: DescartePortal[], primeira: boolean) => Promise<boolean>): Promise<boolean> {
  const trocou = await aba.evaluate(() => {
    const opcao = Array.from(document.querySelectorAll<HTMLElement>('a[data-viewid]')).find((a) => /oportunidades perdidas/i.test(a.textContent ?? ''));
    opcao?.click();
    return !!opcao;
  });
  if (!trocou) return false;
  // A coluna do motivo só existe nesta visão: é a prova de que a tabela certa carregou.
  await aba.waitForFunction(
    () => Array.from(document.querySelectorAll('div.entity-grid.entitylist thead th')).some((t) => /motivo de descarte/i.test(t.textContent ?? '')) && !document.querySelector('div.entity-grid.entitylist .view-loading:not([style*="none"])'),
    undefined,
    { timeout: 30_000 },
  );
  for (let n = 1; n <= MAX_PAGINAS; n++) {
    const linhas = await aba.evaluate(lerLinhas);
    const pagina = linhas.flatMap((l): DescartePortal[] => {
      const em = l.iso ? new Date(l.iso) : l.alterado ? parseDataHoraPortal(l.alterado) : null;
      return em && !Number.isNaN(em.getTime()) ? [{ portalOportunidadeId: l.id.toLowerCase(), motivo: l.motivo, em }] : [];
    });
    if (!(await gravar(pagina, n === 1)) || !linhas.length) break;
    const avancou = await aba.evaluate((proxima) => {
      const a = document.querySelector<HTMLElement>(`.pagination a[data-page="${proxima}"]`);
      a?.click();
      return !!a;
    }, n + 1);
    if (!avancou) break;
    await aba.waitForFunction((antes) => (document.querySelector('div.entity-grid.entitylist tbody tr[data-id]')?.getAttribute('data-id') ?? antes) !== antes, linhas[0].id, { timeout: 30_000 });
  }
  return true;
}

/** Executado no navegador. */
function lerLinhas() {
  return Array.from(document.querySelectorAll('div.entity-grid.entitylist table tbody tr[data-id]')).map((tr) => {
    const txt = (a: string) => (tr.querySelector(`td[data-attribute="${a}"]`)?.textContent ?? '').replace(/\s+/g, ' ').trim() || null;
    return { id: tr.getAttribute('data-id')!, motivo: txt('md_motivo_descarte'), alterado: txt('modifiedon'), iso: tr.querySelector('td[data-attribute="modifiedon"] time')?.getAttribute('datetime') ?? null };
  });
}
