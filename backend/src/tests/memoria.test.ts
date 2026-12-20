/** Medição de memória e reabertura preventiva do navegador (sem banco e sem navegador). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { gerenciador } from '../automacao/manager';
import { limiteMemoriaMb, medirMemoria, processosDoPerfil, processosLinux, usoDoConteinerMb, type Memoria } from '../lib/memoria';

// Nunca o banco do .env: a reabertura registra uma ocorrência e aqui ela deve falhar em silêncio.
process.env.DATABASE_URL = 'postgresql://x:x@127.0.0.1:1/x';

describe('memória', () => {
  let dir = '';
  const gravar = (arquivo: string, texto: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, arquivo)), { recursive: true });
    fs.writeFileSync(path.join(dir, arquivo), texto);
  };
  before(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dione-mem-'))));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('lê limite e uso do contêiner (cgroup v2 e v1), sem o cache descartável', () => {
    gravar('v2/memory.max', '536870912\n');
    gravar('v2/memory.current', String(400 * 1048576));
    gravar('v2/memory.stat', `anon 1\ninactive_file ${100 * 1048576}\n`);
    assert.deepEqual([limiteMemoriaMb(`${dir}/v2`), usoDoConteinerMb(`${dir}/v2`)], [512, 300]);
    gravar('v1/memory/memory.limit_in_bytes', '9223372036854771712');
    gravar('v1/memory/memory.usage_in_bytes', String(50 * 1048576));
    assert.deepEqual([limiteMemoriaMb(`${dir}/v1`), usoDoConteinerMb(`${dir}/v1`)], [null, 50]);
    gravar('livre/memory.max', 'max\n');
    assert.deepEqual([limiteMemoriaMb(`${dir}/livre`), usoDoConteinerMb(`${dir}/livre`)], [null, null]);
  });

  it('acha o navegador do perfil e os filhos dele, e nenhum outro processo', () => {
    const processo = (pid: number, pai: number, nome: string, cmd: string) => {
      gravar(`proc/${pid}/stat`, `${pid} (${nome}) S ${pai} 1 1`);
      gravar(`proc/${pid}/cmdline`, cmd.replaceAll(' ', '\0') + '\0');
    };
    processo(10, 1, 'node', 'node dist/server.js');
    processo(20, 10, 'headless (x) y', '/ms/headless_shell --user-data-dir=/var/data/navegador/abc --x');
    processo(21, 20, 'headless_shell', '/ms/headless_shell --type=zygote');
    processo(22, 21, 'headless_shell', '/ms/headless_shell --type=renderer');
    processo(30, 10, 'headless_shell', '/ms/headless_shell --user-data-dir=/var/data/navegador/abc-teste');
    const todos = processosLinux(`${dir}/proc`);
    assert.deepEqual(processosDoPerfil(todos, '/var/data/navegador/abc').sort(), [20, 21, 22]);
  });

  it('mede o processo atual de verdade', async () => {
    const m = await medirMemoria();
    assert.ok(m.nodeMb > 20 && m.totalMb >= m.nodeMb);
  });

  it('perto do limite por duas medições: pede a reabertura uma única vez; pico curto não reabre', async () => {
    const g = gerenciador as unknown as { execucoes: Map<string, { reabrir: string | null }>; cutucar: () => void };
    const ex = { reabrir: null as string | null };
    const cutucar = g.cutucar;
    g.cutucar = () => undefined;
    g.execucoes.set('teste', ex);
    const em = (totalMb: number) => async (): Promise<Memoria> => ({ totalMb, limiteMb: 512, nodeMb: 100, heapMb: 50, chromiumMb: totalMb - 100, processosChromium: 3, outrosMb: 0 });
    try {
      await gerenciador.vigiarMemoria(em(470));
      await gerenciador.vigiarMemoria(em(300));
      await gerenciador.vigiarMemoria(em(470));
      assert.equal(ex.reabrir, null);
      await gerenciador.vigiarMemoria(em(471));
      assert.match(ex.reabrir!, /471 de 512 MB/);
      ex.reabrir = null;
      for (let i = 0; i < 4; i++) await gerenciador.vigiarMemoria(em(480));
      assert.equal(ex.reabrir, null, 'espera 15 min antes de reabrir de novo');
    } finally {
      g.execucoes.delete('teste');
      g.cutucar = cutucar;
    }
  });
});
