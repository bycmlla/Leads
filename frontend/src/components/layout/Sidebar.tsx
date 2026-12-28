import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { NavLink } from 'react-router';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { DEMO_MODE } from '@/config';
import { cn } from '@/lib/utils';
import { Logo } from './Logo';
import type { ItemMenu } from './navegacao';

export function ListaMenu({ grupos, recolhido, aoNavegar }: { grupos: { grupo?: string; itens: ItemMenu[] }[]; recolhido?: boolean; aoNavegar?: () => void }) {
  return (
    <nav className="flex flex-col gap-5" aria-label="Menu principal">
      {grupos.map((g, i) => (
        <div key={g.grupo ?? i}>
          {g.grupo && !recolhido && <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80">{g.grupo}</p>}
          <ul className="space-y-0.5">
            {g.itens.map((item) => {
              const link = (
                <NavLink
                  to={item.para}
                  end={item.fim}
                  onClick={aoNavegar}
                  className={({ isActive }) =>
                    cn(
                      'group relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all',
                      recolhido && 'justify-center px-2',
                      isActive ? 'bg-sidebar-accent text-sidebar-accent-foreground shadow-[0_4px_12px_-6px_#650d2755] before:absolute before:inset-y-3 before:left-0 before:w-0.5 before:rounded-full before:bg-gold-light' : 'text-sidebar-foreground hover:bg-champagne/55 hover:text-primary',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <item.icone className={cn('size-[18px] shrink-0 transition-colors', isActive ? 'text-gold-light' : 'text-muted-foreground group-hover:text-primary')} aria-hidden />
                      {!recolhido && <span className="truncate">{item.rotulo}</span>}
                    </>
                  )}
                </NavLink>
              );
              return (
                <li key={item.para}>
                  {recolhido ? (
                    <Tooltip>
                      <TooltipTrigger asChild>{link}</TooltipTrigger>
                      <TooltipContent side="right">{item.rotulo}</TooltipContent>
                    </Tooltip>
                  ) : (
                    link
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function Sidebar({ grupos, recolhido, aoRecolher }: { grupos: { grupo?: string; itens: ItemMenu[] }[]; recolhido: boolean; aoRecolher: () => void }) {
  return (
    <aside className={cn('sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[width] duration-200 lg:flex', recolhido ? 'w-[76px]' : 'w-[272px]')}>
      <div className={cn('flex h-24 shrink-0 items-center justify-center border-b border-gold/25 px-5', recolhido && 'px-0')}>
        <Logo recolhido={recolhido} />
      </div>
      {!recolhido && <p className="px-6 pb-1 pt-6 text-[9px] font-medium uppercase tracking-[0.22em] text-gold-dark">Portal de relacionamento</p>}
      <div className="flex-1 overflow-y-auto px-4 py-4 scroll-thin">
        <ListaMenu grupos={grupos} recolhido={recolhido} />
      </div>
      <div className={cn('flex items-center gap-2 border-t border-sidebar-border p-3', recolhido ? 'flex-col' : 'justify-between')}>
        {DEMO_MODE && (
          <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning" title="Dados fictícios — nada é enviado ou gravado no banco">
            {recolhido ? 'Demo' : 'Ambiente de demonstração'}
          </span>
        )}
        <button
          type="button"
          onClick={aoRecolher}
          className="ml-auto grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={recolhido ? 'Expandir menu' : 'Recolher menu'}
        >
          {recolhido ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
        </button>
      </div>
      {!recolhido && <p className="px-5 pb-4 text-[10px] tracking-wide text-muted-foreground">Dione Menezes <span className="text-gold">/</span> Tecnologia CodeIn</p>}
    </aside>
  );
}

/** Navegação inferior no celular (perfil corretora). */
export function NavegacaoInferior({ itens }: { itens: ItemMenu[] }) {
  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-gold/40 bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Menu">
      <ul className="grid auto-cols-fr grid-flow-col">
        {itens.filter((i) => !i.soLateral).map((i) => (
          <li key={i.para}>
            <NavLink to={i.para} end={i.fim} className={({ isActive }) => cn('flex flex-col items-center gap-1 border-t-2 py-2.5 text-[11px] font-medium', isActive ? 'border-gold bg-champagne/35 text-primary' : 'border-transparent text-muted-foreground')}>
              <i.icone className="size-5" aria-hidden />
              {i.curto ?? i.rotulo}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
