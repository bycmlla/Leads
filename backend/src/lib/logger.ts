import fs from 'node:fs';
import path from 'node:path';
import { LOGS_DIR, loadConfig } from './config';
import { scrubSecrets } from './redact';
import { horaLocal } from './time';

/**
 * Logger de eventos operacionais com horário (JSON Lines em logs/<nome>-<data>.jsonl).
 * Toda linha passa por scrubSecrets para nunca conter login/senha do .env.
 */
export class EventLogger {
  private stream: fs.WriteStream;
  private secrets: string[];
  private eco: boolean;
  private rotulo: string;
  readonly file: string;

  /** `segredos`: valores a mascarar; se omitido, usa login/senha do .env (scripts de linha de comando). */
  constructor(name: string, segredos?: string[], opcoes: { eco?: boolean; rotulo?: string } = {}) {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    this.file = path.join(LOGS_DIR, `${name}-${stamp}.jsonl`);
    this.stream = fs.createWriteStream(this.file, { flags: 'a' });
    if (segredos) this.secrets = segredos.filter(Boolean);
    else {
      const cfg = loadConfig();
      this.secrets = [cfg.login, cfg.senha];
    }
    this.eco = opcoes.eco ?? true;
    this.rotulo = opcoes.rotulo ? `[${opcoes.rotulo}] ` : '';
  }

  event(type: string, data: Record<string, unknown> = {}, echo = true): void {
    const ts = new Date().toISOString();
    const line = scrubSecrets(JSON.stringify({ ts, type, ...data }), this.secrets);
    this.stream.write(line + '\n');
    if (echo && this.eco) {
      const local = horaLocal();
      const summary = scrubSecrets(JSON.stringify(data), this.secrets);
      console.log(`${this.rotulo}[${local}] ${type} ${summary.length > 2 ? summary.slice(0, 400) : ''}`);
    }
  }

  close(): Promise<void> {
    return new Promise((resolve) => this.stream.end(resolve));
  }
}
