import { CalendarDays } from 'lucide-react';
import type { ReactNode } from 'react';
import banner from '@/assets/banner9.webp';
import { DataHora } from './Relogio';

export function CabecalhoPainel({ titulo, descricao, categoria, acoes }: { titulo: ReactNode; descricao: ReactNode; categoria: string; acoes?: ReactNode }) {
  return (
    <section className="dashboard-welcome px-5 py-6 sm:px-8 sm:py-7">
      <img src={banner} alt="" className="absolute inset-y-0 right-0 -z-20 h-full w-3/5 object-cover object-[center_60%] opacity-80" />
      <div className="dashboard-welcome__veil absolute inset-0 -z-10" />
      <div className="relative">
        <p className="brand-eyebrow mb-3">{categoria}</p>
        <h1 className="font-display text-[38px] font-medium leading-none tracking-tight text-navy sm:text-5xl">{titulo}</h1>
        <p className="mt-3 max-w-md text-sm leading-relaxed text-navy/75">{descricao}</p>
        <p className="mt-5 flex items-center gap-2 text-xs text-navy/70">
          <CalendarDays className="size-3.5 shrink-0 text-gold-dark" aria-hidden />
          <DataHora />
        </p>
        {acoes && <div className="mt-5 flex flex-wrap gap-2">{acoes}</div>}
      </div>
    </section>
  );
}
