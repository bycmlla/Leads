import { useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, ApiError, BackendOfflineError } from '@/api';
import { definirFuso } from '@/lib/format';
import type { Papel, Usuario } from '@/types';

interface AuthValor {
  usuario: Usuario | null;
  carregando: boolean;
  backendOffline: boolean;
  entrar(email: string, senha: string, papel: Papel): Promise<Usuario>;
  sair(): Promise<void>;
  atualizarUsuario(u: Usuario): void;
  tentarNovamente(): void;
  /** Administrador: corretor selecionado para as telas administrativas. */
  corretorSelecionado: string | null;
  selecionarCorretor(id: string | null): void;
}

const Ctx = createContext<AuthValor | null>(null);
const CHAVE_SEL = 'dione-corretor-selecionado';

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [backendOffline, setBackendOffline] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [corretorSelecionado, setSel] = useState<string | null>(() => localStorage.getItem(CHAVE_SEL));

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    api
      .me()
      .then((u) => {
        if (!vivo) return;
        definirFuso(u.fusoHorario);
        setUsuario(u);
        setBackendOffline(false);
      })
      .catch((e) => {
        if (!vivo) return;
        setUsuario(null);
        setBackendOffline(e instanceof BackendOfflineError);
      })
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
  }, [tentativa]);

  const entrar = useCallback(
    async (email: string, senha: string, papel: Papel) => {
      try {
        const s = await api.login(email, senha, papel);
        definirFuso(s.usuario.fusoHorario);
        qc.clear();
        setUsuario(s.usuario);
        setBackendOffline(false);
        return s.usuario;
      } catch (e) {
        if (e instanceof BackendOfflineError) setBackendOffline(true);
        throw e;
      }
    },
    [qc],
  );

  const sair = useCallback(async () => {
    await api.logout();
    qc.clear();
    setUsuario(null);
  }, [qc]);

  const selecionarCorretor = useCallback((id: string | null) => {
    setSel(id);
    if (id) localStorage.setItem(CHAVE_SEL, id);
    else localStorage.removeItem(CHAVE_SEL);
  }, []);

  const valor = useMemo<AuthValor>(
    () => ({
      usuario,
      carregando,
      backendOffline,
      entrar,
      sair,
      atualizarUsuario: setUsuario,
      tentarNovamente: () => setTentativa((t) => t + 1),
      corretorSelecionado,
      selecionarCorretor,
    }),
    [usuario, carregando, backendOffline, entrar, sair, corretorSelecionado, selecionarCorretor],
  );
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth fora do AuthProvider');
  return v;
}

export function mensagemErro(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof Error) return e.message;
  return 'Algo deu errado. Tente novamente.';
}
