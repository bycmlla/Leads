import { DEMO_MODE } from '@/config';
import type { Api } from './client';
import { demoApi } from './demo/demoApi';
import { httpApi } from './http';

/** Escolhido uma única vez pelo .env (VITE_DEMO_MODE). Nunca alterna sozinho para dados fictícios. */
export const api: Api = DEMO_MODE ? demoApi : httpApi;
export { demoApi };
export * from './client';
