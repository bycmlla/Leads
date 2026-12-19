import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';
import { poolConfig } from './connection';

let instance: PrismaClient | null = null;

/**
 * PrismaClient único por processo, sobre o driver `pg` (TLS verificado, sessão em UTC).
 * Logs de query desligados: queries podem conter dados pessoais.
 */
export function getPrisma(): PrismaClient {
  if (!instance) {
    const adapter = new PrismaPg(poolConfig());
    instance = new PrismaClient({ adapter, log: ['warn', 'error'] });
  }
  return instance;
}

export async function disconnectPrisma(): Promise<void> {
  if (instance) {
    await instance.$disconnect();
    instance = null;
  }
}

export type { PrismaClient };
