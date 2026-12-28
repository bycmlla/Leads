/**
 * Lê no Portal GO os leads descartados e o motivo, sem esperar o robô (que faz o mesmo a cada 10 minutos).
 * No portal é sempre somente leitura.
 *
 *   npm run leads:descartes                → SIMULAÇÃO: mostra o que mudaria, não grava nada
 *   npm run leads:descartes -- --aplicar   → marca os leads como descartados, com motivo e data
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureLoggedIn } from '../auth/session';
import { lerDescartes } from '../automacao/descartes';
import { disconnectPrisma, getPrisma } from '../db/client';
import { fecharNavegador, openBrowser } from '../lib/browser';
import { installReadOnlyGuard } from '../lib/guard';
import { EventLogger } from '../lib/logger';
import { gravarDescartes } from '../servicos/descartes';
import { credenciaisPortal } from '../servicos/integracoes';

async function main() {
  const aplicar = process.argv.includes('--aplicar');
  console.log(aplicar ? '\nMarcando os leads descartados.\n' : '\nSIMULAÇÃO (nada será gravado). Use --aplicar para gravar.\n');
  for (const c of await getPrisma().corretor.findMany({ where: { status: 'ATIVO' }, select: { id: true, nome: true } })) {
    const credenciais = await credenciaisPortal(c.id);
    if (!credenciais) continue;
    const log = new EventLogger('descartes', [credenciais.login, credenciais.senha], { eco: false });
    const perfil = fs.mkdtempSync(path.join(os.tmpdir(), 'dione-descartes-'));
    const ctx = await openBrowser({ perfil, headless: true });
    try {
      const guarda = await installReadOnlyGuard(ctx, log, credenciais.url);
      const page = ctx.pages()[0] ?? (await ctx.newPage());
      await ensureLoggedIn(page, log, credenciais, { aguardarIntervencao: false });
      guarda.setAllowLogin(false);
      await page.goto(new URL('/oportunidades/', credenciais.url).toString(), { waitUntil: 'domcontentloaded', timeout: 90_000 });
      await page.waitForSelector('a[data-viewid]', { timeout: 45_000, state: 'attached' });
      await page.waitForFunction(() => !document.querySelector('div.entity-grid.entitylist .view-loading:not([style*="none"])'), undefined, { timeout: 30_000 });
      const total = { descartados: 0, reabertos: 0 };
      await lerDescartes(page, async (pagina, primeira) => {
        const motivos = new Map(pagina.map((d) => [d.portalOportunidadeId, d]));
        const r = await gravarDescartes(c.id, pagina, { primeira, simular: !aplicar });
        const leads = await getPrisma().lead.findMany({ where: { corretorId: c.id, mdvop: { in: r.descartados } }, select: { mdvop: true, portalOportunidadeId: true } });
        for (const l of leads) console.log(`  • ${l.mdvop} → Descartado · ${motivos.get(l.portalOportunidadeId!)?.motivo ?? 'motivo não informado'} · ${motivos.get(l.portalOportunidadeId!)?.em.toLocaleString('pt-BR', { timeZone: 'America/Bahia', dateStyle: 'short', timeStyle: 'short' })}`);
        for (const m of r.reabertos) console.log(`  • ${m} → ativo de novo (descarte desfeito no portal)`);
        total.descartados += r.descartados.length;
        total.reabertos += r.reabertos.length;
        return r.descartados.length > 0;
      });
      console.log(`\n${c.nome}: ${total.descartados} descartado(s), ${total.reabertos} reaberto(s).`);
    } finally {
      await fecharNavegador(ctx, perfil);
      fs.rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      await log.close();
    }
  }
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => disconnectPrisma());
