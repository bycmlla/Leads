/** Configuração vinda do .env do frontend (VITE_*). */
const env = import.meta.env;

export const DEMO_MODE = String(env.VITE_DEMO_MODE ?? 'false').toLowerCase() === 'true';
export const API_URL = String(env.VITE_API_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
export const FUSO_PADRAO = 'America/Bahia';
