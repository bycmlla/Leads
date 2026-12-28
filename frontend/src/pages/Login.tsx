import { ArrowRight, CloudOff, Eye, EyeOff, KeyRound, Loader2, LockKeyhole, Mail, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { BackendOfflineError } from '@/api';
import { mensagemErro, useAuth } from '@/auth/AuthContext';
import { destinoAposEntrar } from '@/auth/destino';
import { BannerLogin } from '@/components/layout/BannerLogin';
import { Logo } from '@/components/layout/Logo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DEMO_MODE } from '@/config';
import type { Papel } from '@/types';

export function Login({ papel = 'CORRETOR' }: { papel?: Papel }) {
  const { usuario, entrar, backendOffline } = useAuth();
  const navegar = useNavigate();
  const { state } = useLocation();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const administrativo = papel === 'ADMIN';

  if (usuario) return <Navigate to={destinoAposEntrar(usuario.papel, state)} replace />;

  async function acessar() {
    setErro(null);
    setEnviando(true);
    try {
      const u = await entrar(email, senha, papel);
      toast.success(`Bem-vinda(o), ${u.nome.split(' ')[0]}!`);
      navegar(destinoAposEntrar(u.papel, state), { replace: true });
    } catch (err) {
      setErro(err instanceof BackendOfflineError ? 'O servidor está desconectado no momento. Tente novamente em instantes.' : mensagemErro(err));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.2fr_1fr]">
      <BannerLogin />

      <main className="relative flex min-h-dvh flex-col justify-between bg-background px-6 py-8 sm:px-12 xl:px-16">
        <div className="flex justify-center lg:justify-start">
          <div className="lg:hidden"><Logo className="brand-logo--hero" /></div>
          <p className="hidden text-[10px] font-medium uppercase tracking-[0.24em] text-gold-dark lg:block">Dione Menezes · Portal de relacionamento</p>
        </div>
        <div className="my-auto w-full max-w-[400px] self-center py-8 animate-fade-up">
          <span className="mb-7 grid size-12 place-items-center rounded-full border border-gold/40 bg-champagne/45 text-primary" aria-hidden>
            {administrativo ? <LockKeyhole className="size-5" /> : <UserRound className="size-5" />}
          </span>
          <p className="brand-eyebrow mb-3">{administrativo ? 'Gestão e acompanhamento' : 'Seu espaço de conexões'}</p>
          <h2 className="font-display text-[44px] font-medium leading-none tracking-tight text-navy sm:text-[52px]">{administrativo ? 'Acesso administrativo' : 'Portal da corretora'}</h2>
          <p className="mt-4 max-w-sm text-sm leading-relaxed text-muted-foreground">
            {administrativo ? 'Entre com sua conta CodeIn para gerenciar o Dione CRM.' : 'Entre com seu login e senha para acompanhar seus clientes e atendimentos.'}
          </p>

          {!DEMO_MODE && backendOffline && (
            <div className="mt-6 flex items-start gap-3 rounded-lg border border-warning/30 bg-warning-soft p-3 text-sm text-warning" role="alert">
              <CloudOff className="mt-0.5 size-4 shrink-0" />
              <span>O backend está desconectado. Verifique se o servidor está em execução.</span>
            </div>
          )}

          <form
            className="mt-8 space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!enviando) void acessar();
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="email" className="text-xs font-medium tracking-wide">Login</Label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-4 top-4 size-4 text-gold-dark" aria-hidden />
                <Input id="email" name="username" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Seu e-mail de acesso" required disabled={enviando} className="h-12 rounded-lg border-input bg-white/80 pl-11 shadow-none focus-visible:border-gold focus-visible:ring-gold/15" />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="senha" className="text-xs font-medium tracking-wide">Senha</Label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-4 top-4 size-4 text-gold-dark" aria-hidden />
                <Input id="senha" name="password" type={mostrarSenha ? 'text' : 'password'} autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} placeholder="Digite sua senha" required disabled={enviando} className="h-12 rounded-lg border-input bg-white/80 pl-11 pr-12 shadow-none focus-visible:border-gold focus-visible:ring-gold/15" />
                <button type="button" onClick={() => setMostrarSenha((v) => !v)} disabled={enviando} aria-label={mostrarSenha ? 'Ocultar senha' : 'Mostrar senha'} aria-pressed={mostrarSenha} className="absolute right-1 top-1 grid size-10 place-items-center rounded-md text-muted-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-gold">
                  {mostrarSenha ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
            {erro && (
              <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
                {erro}
              </p>
            )}
            <Button type="submit" className="h-12 w-full justify-between rounded-lg border border-gold/35 px-5 text-sm shadow-[0_5px_18px_-8px_#650d2755]" disabled={enviando}>
              <span>{enviando ? 'Entrando…' : 'Entrar no portal'}</span>
              {enviando ? <Loader2 className="animate-spin" /> : <ArrowRight className="size-4" />}
            </Button>
          </form>
          <p className="mt-6 text-center text-xs leading-relaxed text-muted-foreground">Problemas para acessar? Fale com a equipe CodeIn.</p>
        </div>
        <footer className="flex items-center justify-between gap-4 border-t border-gold/30 pt-5 text-[10px] tracking-wide text-muted-foreground">
          <span>Dione Menezes · Especialista Moura Dubeux</span>
          <span className="shrink-0">por <span className="font-semibold text-navy">CodeIn</span></span>
        </footer>
      </main>
    </div>
  );
}
