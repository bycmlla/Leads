import { useState } from 'react';
import banner1 from '@/assets/banner1.webp';
import banner5 from '@/assets/banner5.webp';
import banner9 from '@/assets/banner9.webp';
import { cn } from '@/lib/utils';
import { Logo } from './Logo';

const imagens = [
  { src: banner5, descricao: 'Arquitetura contemporânea com vista para o mar de Salvador' },
  { src: banner1, descricao: 'Empreendimento à beira-mar em Salvador' },
  { src: banner9, descricao: 'Varandas e vista para o mar ao entardecer' },
];

export function BannerLogin() {
  const [atual, setAtual] = useState(0);
  return (
    <aside className="login-hero" aria-label="Dione Menezes, relacionamento imobiliário">
      <img src={imagens[atual].src} alt="" className="absolute inset-0 -z-20 size-full object-cover object-center" fetchPriority="high" />
      <div className="login-hero__veil absolute inset-0 -z-10" />
      <Logo className="brand-logo--hero self-start" />

      <div className="my-auto max-w-[620px] py-8 xl:py-10">
        <p className="brand-eyebrow mb-7">Relacionamentos que abrem portas</p>
        <h1 className="login-hero__title">
          Grandes histórias<br />começam com<br /><em className="text-primary">a conexão certa.</em>
        </h1>
        <p className="mt-7 max-w-[390px] text-sm leading-relaxed text-navy/85 xl:text-base">
          Cada cliente, uma nova possibilidade. Um espaço para cultivar relacionamentos e transformar oportunidades em novos capítulos.
        </p>
      </div>

      <div className="flex items-end justify-between gap-5 border-t border-gold/50 pt-5">
        <div>
          <p className="font-display text-2xl italic text-navy">Mais que imóveis, novos capítulos.</p>
          <p className="mt-1 text-[10px] uppercase tracking-[0.2em] text-navy/70">Dione Menezes · Moura Dubeux</p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5" role="group" aria-label="Imagens dos empreendimentos">
          {imagens.map((imagem, i) => (
            <button
              key={imagem.src}
              type="button"
              onClick={() => setAtual(i)}
              aria-label={`Ver imagem ${i + 1}: ${imagem.descricao}`}
              aria-pressed={atual === i}
              className="grid size-9 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span className={cn('h-1.5 rounded-full transition-all', atual === i ? 'w-7 bg-primary' : 'w-1.5 bg-navy/30')} />
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
