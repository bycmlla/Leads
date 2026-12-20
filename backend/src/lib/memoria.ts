/**
 * Consumo TOTAL de memória: Node + todos os processos do Chromium (e de qualquer programa aberto por nós).
 * process.memoryUsage() só enxerga o Node; quem estoura o limite do Render é a soma.
 *
 *  • Linux (Render): /proc para os processos (PSS: memória compartilhada dividida, sem contar duas vezes) e o
 *    cgroup para o total do contêiner, que é o número usado para derrubar o serviço.
 *  • Windows (desenvolvimento): PowerShell, memória privada de cada processo.
 * Também encerra navegadores esquecidos: só os que usam o NOSSO perfil e só em Linux.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const MB = 1048576;

export interface Memoria {
  /** Uso que conta para o limite: contêiner (Render) ou a soma dos processos. */
  totalMb: number;
  /** null = sem limite conhecido (máquina local). */
  limiteMb: number | null;
  nodeMb: number;
  heapMb: number;
  chromiumMb: number;
  processosChromium: number;
  outrosMb: number;
}

interface Processo {
  pid: number;
  pai: number;
  comando: string;
  mb: number;
}

const ler = (arquivo: string) => {
  try {
    return fs.readFileSync(arquivo, 'utf8');
  } catch {
    return null;
  }
};
const numero = (arquivo: string) => {
  const n = Number(ler(arquivo)?.trim());
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Limite do contêiner em MB (cgroup v2 ou v1). MEMORIA_LIMITE_MB tem prioridade. */
export function limiteMemoriaMb(raiz = '/sys/fs/cgroup'): number | null {
  const fixo = Number(process.env.MEMORIA_LIMITE_MB);
  if (fixo > 0) return fixo;
  const bytes = numero(`${raiz}/memory.max`) ?? numero(`${raiz}/memory/memory.limit_in_bytes`);
  return bytes && bytes < 2 ** 40 ? Math.round(bytes / MB) : null; // v1 sem limite devolve um número gigante
}

/** Uso do contêiner sem o cache de arquivos que o sistema descarta sozinho. */
export function usoDoConteinerMb(raiz = '/sys/fs/cgroup'): number | null {
  const v2 = numero(`${raiz}/memory.current`);
  const uso = v2 ?? numero(`${raiz}/memory/memory.usage_in_bytes`);
  if (!uso) return null;
  const stat = ler(v2 ? `${raiz}/memory.stat` : `${raiz}/memory/memory.stat`) ?? '';
  const inativo = Number(/^(?:total_)?inactive_file (\d+)$/m.exec(stat)?.[1] ?? 0);
  return Math.round(Math.max(0, uso - inativo) / MB);
}

function descendentes(todos: Processo[], raiz: number): Processo[] {
  const achados: Processo[] = [];
  let pais = new Set([raiz]);
  while (pais.size) {
    const filhos = todos.filter((p) => pais.has(p.pai) && !achados.includes(p));
    achados.push(...filhos);
    pais = new Set(filhos.map((p) => p.pid));
  }
  return achados;
}

/** Processos do Linux. `raiz` só muda nos testes. */
export function processosLinux(raiz = '/proc'): Processo[] {
  const lista: Processo[] = [];
  for (const nome of fs.readdirSync(raiz)) {
    if (!/^\d+$/.test(nome)) continue;
    const stat = ler(`${raiz}/${nome}/stat`);
    if (!stat) continue; // terminou entre a listagem e a leitura
    // "pid (comando) estado pai …": o comando pode ter espaços e parênteses.
    const [, pai] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    lista.push({ pid: Number(nome), pai: Number(pai), comando: (ler(`${raiz}/${nome}/cmdline`) ?? '').replace(/\0/g, ' ').trim(), mb: 0 });
  }
  return lista;
}

function memoriaLinuxMb(pid: number): number {
  const pss = /^Pss:\s+(\d+) kB/m.exec(ler(`/proc/${pid}/smaps_rollup`) ?? '')?.[1];
  const rss = pss ?? /^VmRSS:\s+(\d+) kB/m.exec(ler(`/proc/${pid}/status`) ?? '')?.[1];
  return Number(rss ?? 0) / 1024;
}

async function processosWindows(): Promise<Processo[]> {
  const script =
    '$w=@{};Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property IDProcess,WorkingSetPrivate|%{$w[[int]$_.IDProcess]=$_.WorkingSetPrivate};' +
    '@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name|%{[pscustomobject]@{pid=$_.ProcessId;pai=$_.ParentProcessId;comando=$_.Name;mb=$w[[int]$_.ProcessId]/1MB}})|ConvertTo-Json -Compress';
  const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 20_000, maxBuffer: 1 << 24, windowsHide: true });
  return JSON.parse(stdout) as Processo[];
}

const CHROMIUM = /chrom(e|ium)|headless[_-]shell/i;

export async function medirMemoria(): Promise<Memoria> {
  const m = process.memoryUsage();
  const linux = process.platform === 'linux';
  let filhos: Processo[] = [];
  try {
    if (linux) {
      filhos = descendentes(processosLinux(), process.pid);
      for (const p of filhos) p.mb = memoriaLinuxMb(p.pid);
    } else if (process.platform === 'win32') {
      // A própria medição abre um PowerShell: não entra na conta.
      filhos = descendentes(await processosWindows(), process.pid).filter((p) => !/powershell|conhost/i.test(p.comando));
    }
  } catch {
    /* sem a lista de processos, vale o que o Node sabe de si */
  }
  const soma = (ps: Processo[]) => ps.reduce((a, p) => a + p.mb, 0);
  const chromium = filhos.filter((p) => CHROMIUM.test(p.comando));
  const node = (linux && memoriaLinuxMb(process.pid)) || m.rss / MB;
  const r = {
    nodeMb: Math.round(node),
    heapMb: Math.round(m.heapUsed / MB),
    chromiumMb: Math.round(soma(chromium)),
    processosChromium: chromium.length,
    outrosMb: Math.round(soma(filhos) - soma(chromium)),
  };
  const limiteMb = limiteMemoriaMb();
  return { ...r, limiteMb, totalMb: (linux && limiteMb ? usoDoConteinerMb() : null) ?? r.nodeMb + r.chromiumMb + r.outrosMb };
}

export const descreverMemoria = (m: Memoria) =>
  `${m.totalMb} MB${m.limiteMb ? ` de ${m.limiteMb} MB (${Math.round((m.totalMb / m.limiteMb) * 100)}%)` : ''} · servidor ${m.nodeMb} MB · navegador ${m.chromiumMb} MB em ${m.processosChromium} processo(s)${m.outrosMb ? ` · outros ${m.outrosMb} MB` : ''}`;

/**
 * Encerra à força navegadores que sobraram usando este perfil (travados ou órfãos de uma queda).
 * Devolve quantos processos foram encerrados. No Windows o próprio Playwright encerra a árvore.
 */
export function encerrarSobras(perfil: string): number {
  if (process.platform !== 'linux') return 0;
  const alvos = processosDoPerfil(processosLinux(), perfil);
  for (const pid of alvos) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* já terminou */
    }
  }
  return alvos.length;
}

/** PIDs dos navegadores abertos com exatamente este perfil e de tudo o que eles abriram. */
export function processosDoPerfil(todos: Processo[], perfil: string): number[] {
  const donos = todos.filter((p) => p.pid !== process.pid && `${p.comando} `.includes(`--user-data-dir=${perfil} `));
  return [...new Set(donos.flatMap((d) => [d, ...descendentes(todos, d.pid)]).map((p) => p.pid))];
}
