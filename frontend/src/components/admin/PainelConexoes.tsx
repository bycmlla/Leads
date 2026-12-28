import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, KeyRound, Link2, Loader2, LogIn, LogOut, type LucideIcon, Plug, RefreshCw, Send, Settings2, SlidersHorizontal, ShieldCheck, Unplug, Webhook } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { api } from '@/api';
import { mensagemErro } from '@/auth/AuthContext';
import { IconeWhatsapp } from '@/components/common/Acoes';
import { ErroCarregar, LinhasCarregando, Vazio } from '@/components/common/Estados';
import { Pill } from '@/components/common/Pill';
import { SeloConexao, SeloMensagem } from '@/components/common/Selos';
import { useWhatsapp } from '@/components/whatsapp/IndicadorWhatsapp';
import { TesteEnvio } from '@/components/whatsapp/TesteEnvio';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import { formatarDataHora, formatarTelefone, telefoneE164, tempoRelativo } from '@/lib/format';
import type { ConexaoWhatsapp, EventoTelegram, ModoWhatsapp, ProvedorWhatsapp, ResultadoTeste, SituacaoWhatsapp } from '@/types';

const MODOS: { valor: 'baileys' | 'assistido' | 'meta' | '360dialog'; nome: string; descricao: string }[] = [
  { valor: 'baileys', nome: 'WhatsApp da corretora (QR Code)', descricao: 'Envio automático pelo próprio número, que continua no celular. Sem custo e sem aprovação da Meta, mas não é a API oficial: o WhatsApp pode limitar ou bloquear o número.' },
  { valor: 'assistido', nome: 'Envio assistido', descricao: 'A mensagem chega pronta e a corretora envia do próprio celular. Sem API, sem custo e sem aprovação.' },
  { valor: 'meta', nome: 'API oficial da Meta', descricao: 'Envio automático com modelo aprovado. O número da API deixa de funcionar no aplicativo do celular.' },
  { valor: '360dialog', nome: 'API oficial pela 360dialog', descricao: 'Envio automático por um parceiro da Meta, que permite manter o número no WhatsApp Business do celular. Serviço pago.' },
];
const SUBTITULO: Record<ProvedorWhatsapp, string> = { baileys: 'Número da corretora, conectado por QR Code', assistido: 'Envio assistido, pelo celular da corretora', meta: 'API oficial da Meta', '360dialog': 'API oficial pela 360dialog', simulado: 'Simulador (testes)' };

const EVENTOS: { chave: EventoTelegram; rotulo: string }[] = [
  { chave: 'NOVO_LEAD', rotulo: 'Novo lead recebido' },
  { chave: 'LEAD_ACEITO', rotulo: 'Lead aceito' },
  { chave: 'MENSAGEM_ENVIADA', rotulo: 'Mensagem enviada' },
  { chave: 'RESPOSTA_CLIENTE', rotulo: 'Cliente respondeu' },
  { chave: 'LEMBRETE', rotulo: 'Lembretes de retorno' },
  { chave: 'SESSAO_EXPIRADA', rotulo: 'Sessão do portal expirada' },
  { chave: 'ROBO_PARADO', rotulo: 'Robô parado' },
  { chave: 'ERRO', rotulo: 'Erros' },
];

function Cartao({ icone: I, cor, titulo, subtitulo, estado, children, acoes }: { icone: LucideIcon | typeof IconeWhatsapp; cor: string; titulo: string; subtitulo: string; estado: ReactNode; children: ReactNode; acoes: ReactNode }) {
  return (
    <article className="card-surface flex flex-col">
      <header className="flex items-start gap-3 border-b p-5">
        <span className={`grid size-11 shrink-0 place-items-center rounded-xl ${cor}`}>
          <I className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{titulo}</h3>
          <p className="text-sm text-muted-foreground">{subtitulo}</p>
        </div>
        {estado}
      </header>
      <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 p-5 text-sm">{children}</dl>
      <footer className="flex flex-wrap gap-2 border-t p-4">{acoes}</footer>
    </article>
  );
}

function Item({ rotulo, children, largo }: { rotulo: string; children: ReactNode; largo?: boolean }) {
  return (
    <div className={largo ? 'col-span-2' : undefined}>
      <dt className="text-xs text-muted-foreground">{rotulo}</dt>
      <dd className="mt-0.5 break-words font-medium">{children}</dd>
    </div>
  );
}

function aviso(r: ResultadoTeste) {
  if (r.ok) toast.success(r.mensagem, { description: r.detalhes?.join(' · ') });
  else toast.warning(r.mensagem, { description: r.detalhes?.join(' · ') });
}

export function PainelConexoes({ corretorId }: { corretorId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['conexoes', corretorId], queryFn: () => api.conexoes(corretorId), refetchInterval: 20_000 });
  const atualizar = () => {
    qc.invalidateQueries({ queryKey: ['conexoes', corretorId] });
    qc.invalidateQueries({ queryKey: ['automacoes', corretorId] });
    qc.invalidateQueries({ queryKey: ['operacao'] });
  };
  const portal = useMutation({ mutationFn: (c: 'conectar' | 'desconectar' | 'reconectar' | 'testar') => api.comandoPortal(corretorId, c), onSuccess: (r) => (aviso(r), atualizar()), onError: (e) => toast.error(mensagemErro(e)) });
  const whats = useMutation({ mutationFn: (c: 'testar' | 'desconectar' | 'reconectar') => api.comandoWhatsapp(corretorId, c), onSuccess: (r) => (aviso(r), atualizar()), onError: (e) => toast.error(mensagemErro(e)) });
  const tele = useMutation({ mutationFn: (c: 'testar' | 'notificacao-teste') => api.comandoTelegram(corretorId, c), onSuccess: (r) => (aviso(r), atualizar()), onError: (e) => toast.error(mensagemErro(e)) });
  const zap = useWhatsapp(corretorId);
  const [dialogo, setDialogo] = useState<null | 'portal' | 'whatsapp' | 'telegram' | 'teste' | 'historico' | 'modo'>(null);

  if (q.isLoading) return <LinhasCarregando linhas={6} />;
  if (q.error || !q.data) return <ErroCarregar erro={q.error} aoTentar={() => q.refetch()} />;
  const { portal: p, whatsapp: w, telegram: t } = q.data;
  const assistido = w.provedor === 'assistido';
  const porQr = w.provedor === 'baileys';
  const carregando = (m: { isPending: boolean; variables?: unknown }, v: string) => m.isPending && m.variables === v;

  return (
    <>
      <div className="grid gap-4 xl:grid-cols-3">
        <Cartao icone={Plug} cor="bg-accent text-primary" titulo="Portal GO" subtitulo="Moura Dubeux · captação de leads" estado={<SeloConexao estado={p.estado} />}
          acoes={
            <>
              {p.estado === 'CONECTADO' ? (
                <Button size="sm" variant="outline" onClick={() => portal.mutate('desconectar')} disabled={portal.isPending}>
                  {carregando(portal, 'desconectar') ? <Loader2 className="animate-spin" /> : <LogOut />} Desconectar
                </Button>
              ) : (
                <Button size="sm" onClick={() => portal.mutate('conectar')} disabled={portal.isPending || !p.credenciaisConfiguradas}>
                  {carregando(portal, 'conectar') ? <Loader2 className="animate-spin" /> : <LogIn />} Conectar
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => portal.mutate('reconectar')} disabled={portal.isPending || !p.credenciaisConfiguradas}>
                {carregando(portal, 'reconectar') ? <Loader2 className="animate-spin" /> : <RefreshCw />} Reconectar
              </Button>
              <Button size="sm" variant="outline" onClick={() => portal.mutate('testar')} disabled={portal.isPending || !p.credenciaisConfiguradas}>
                {carregando(portal, 'testar') ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Testar conexão
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDialogo('portal')}>
                <KeyRound /> Credenciais
              </Button>
            </>
          }
        >
          <Item rotulo="Conta conectada" largo>{p.conta ?? "—"}</Item>
          <Item rotulo="Sessão">{{ ATIVA: 'Ativa', EXPIRADA: 'Expirada', INEXISTENTE: 'Sem sessão', AGUARDANDO_INTERVENCAO: 'Aguardando intervenção' }[p.sessao]}</Item>
          <Item rotulo="Status no portal">
            <Pill tom={p.presenca === 'ONLINE' ? 'sucesso' : p.presenca === 'OFFLINE' ? 'neutro' : 'neutro'} icone={false}>
              {p.presenca === 'ONLINE' ? 'Online' : p.presenca === 'OFFLINE' ? 'Offline' : 'Desconhecido'}
            </Pill>
          </Item>
          <Item rotulo="Modo">{p.somenteLeitura ? <Pill tom="info">Somente leitura</Pill> : <Pill tom="aviso">Ações reais autorizadas</Pill>}</Item>
          <Item rotulo="Última verificação">{tempoRelativo(p.ultimaVerificacaoEm)}</Item>
          <Item rotulo="Último login">{formatarDataHora(p.ultimoLoginEm)}</Item>
          <Item rotulo="Situação" largo>
            <span className="font-normal text-muted-foreground">{p.detalhe}</span>
          </Item>
        </Cartao>

        <Cartao icone={IconeWhatsapp} cor="bg-[#25D366]/12 text-[#128C4A]" titulo="WhatsApp" subtitulo={SUBTITULO[w.provedor] ?? SUBTITULO.meta} estado={<SeloConexao estado={w.estado} />}
          acoes={
            <>
              <Button size="sm" onClick={() => setDialogo('whatsapp')}>
                <Link2 /> {w.configurado ? 'Configurar' : 'Escolher modo de envio'}
              </Button>
              {porQr && (
                <Button asChild size="sm" variant="outline">
                  <Link to={`/ver-como/${corretorId}/whatsapp`}>
                    <Plug /> Conectar número
                  </Link>
                </Button>
              )}
              <Button size="sm" variant="outline" onClick={() => setDialogo('modo')} disabled={!zap.data}>
                <SlidersHorizontal /> Modo e limite
              </Button>
              {w.configurado && !assistido && !porQr && (
                <>
                  {w.estado === 'CONECTADO' ? (
                    <Button size="sm" variant="outline" onClick={() => whats.mutate('desconectar')} disabled={whats.isPending}>
                      <Unplug /> Desconectar
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => whats.mutate('reconectar')} disabled={whats.isPending}>
                      <RefreshCw /> Reconectar
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => whats.mutate('testar')} disabled={whats.isPending}>
                    {carregando(whats, 'testar') ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Testar
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setDialogo('teste')}>
                    <Send /> Mensagem de teste
                  </Button>
                </>
              )}
              <Button size="sm" variant="ghost" onClick={() => setDialogo('historico')}>
                <History /> Histórico
              </Button>
            </>
          }
        >
          {w.bloqueio && (
            <div role="alert" className="col-span-2 rounded-lg bg-danger-soft px-3 py-2 text-danger">
              <p className="font-semibold">Conta impedida de enviar (código {w.bloqueio.codigo})</p>
              <p className="mt-0.5">{w.bloqueio.motivo}</p>
              <p className="mt-1">Enquanto isso, as mensagens vão prontas para a corretora enviar.</p>
            </div>
          )}
          {zap.data && (
            <>
              <Item rotulo="Modo de envio">{zap.data.modo === 'PRODUCAO' ? <Pill tom="sucesso">Produção</Pill> : <Pill tom="aviso">Teste</Pill>}</Item>
              <Item rotulo="Primeiros contatos hoje">
                <span className="tabular">{zap.data.enviadasHoje} de {zap.data.limiteDiario}</span>
              </Item>
            </>
          )}
          {porQr && (
            <>
              <Item rotulo="Número conectado">{w.numero ? formatarTelefone(w.numero) : '—'}</Item>
              <Item rotulo="Última conexão">{formatarDataHora(w.ultimaVerificacaoEm)}</Item>
            </>
          )}
          {!assistido && !porQr && (
            <>
          <Item rotulo="Número conectado">{w.numero ? formatarTelefone(w.numero.replace(/\s|-/g, '')) : '—'}</Item>
          <Item rotulo="Nome da conta">{w.nomeConta ?? '—'}</Item>
          <Item rotulo="Modelo aprovado padrão">{w.modeloPadrao ?? '—'}</Item>
          <Item rotulo="Última verificação">{tempoRelativo(w.ultimaVerificacaoEm)}</Item>
          <Item rotulo="Webhook" largo>
            <span className="flex items-center gap-1.5 font-mono text-xs font-normal text-muted-foreground">
              <Webhook className="size-3.5 shrink-0" /> {w.webhookUrl ?? 'definido após o deploy'}
            </span>
          </Item>
            </>
          )}
          <Item rotulo="Situação" largo>
            <span className="font-normal text-muted-foreground">{w.detalhe}</span>
          </Item>
        </Cartao>

        <Cartao icone={Send} cor="bg-[#229ED9]/12 text-[#1c7fb0]" titulo="Telegram" subtitulo="Avisos para a corretora e para a equipe" estado={<SeloConexao estado={t.estado} />}
          acoes={
            <>
              <Button size="sm" onClick={() => setDialogo('telegram')}>
                <Settings2 /> Configurar
              </Button>
              <Button size="sm" variant="outline" onClick={() => tele.mutate('testar')} disabled={tele.isPending || !t.configurado}>
                {carregando(tele, 'testar') ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Testar conexão
              </Button>
              <Button size="sm" variant="outline" onClick={() => tele.mutate('notificacao-teste')} disabled={tele.isPending || !t.configurado}>
                {carregando(tele, 'notificacao-teste') ? <Loader2 className="animate-spin" /> : <Send />} Notificação de teste
              </Button>
            </>
          }
        >
          <Item rotulo="Notificações">{t.ativo ? <Pill tom="sucesso">Ativadas</Pill> : <Pill tom="neutro" icone="pausa">Desativadas</Pill>}</Item>
          <Item rotulo="Bot">{t.nomeBot ? `@${t.nomeBot}` : '—'}</Item>
          <Item rotulo="Chat de destino">{t.chatId ?? '—'}</Item>
          <Item rotulo="Última verificação">{tempoRelativo(t.ultimaVerificacaoEm)}</Item>
          <Item rotulo="Acontecimentos notificados" largo>
            <span className="flex flex-wrap gap-1">
              {t.eventos.length ? t.eventos.map((e) => <Pill key={e} tom="roxo" icone={false}>{EVENTOS.find((x) => x.chave === e)?.rotulo ?? e}</Pill>) : '—'}
            </span>
          </Item>
        </Cartao>
      </div>
      {porQr && zap.data && <TesteEnvio key={corretorId} s={zap.data} corretorId={corretorId} className="mt-4" />}

      <DialogoPortal aberto={dialogo === 'portal'} aoFechar={() => setDialogo(null)} corretorId={corretorId} contaAtual={p.conta} />
      <DialogoWhatsapp aberto={dialogo === 'whatsapp'} aoFechar={() => setDialogo(null)} corretorId={corretorId} atual={w} />
      <DialogoTelegram aberto={dialogo === 'telegram'} aoFechar={() => setDialogo(null)} corretorId={corretorId} atual={t} />
      <DialogoMensagemTeste aberto={dialogo === 'teste'} aoFechar={() => setDialogo(null)} corretorId={corretorId} />
      <DialogoHistorico aberto={dialogo === 'historico'} aoFechar={() => setDialogo(null)} corretorId={corretorId} />
      {dialogo === 'modo' && zap.data && <DialogoModo s={zap.data} aoFechar={() => setDialogo(null)} corretorId={corretorId} />}
    </>
  );
}

/** Teste ou produção, com a confirmação do consentimento, e o limite diário de primeiros contatos. */
function DialogoModo({ s, aoFechar, corretorId }: { s: SituacaoWhatsapp; aoFechar: () => void; corretorId: string }) {
  const [modo, setModo] = useState<ModoWhatsapp>(s.modo);
  const [consentimento, setConsentimento] = useState(false);
  const [limite, setLimite] = useState(String(s.limiteDiario));
  const qc = useQueryClient();
  const n = Number(limite);
  const limiteValido = /^\d+$/.test(limite) && n >= 1 && n <= 200;
  const ligando = modo === 'PRODUCAO' && s.modo === 'TESTE';
  const salvar = useMutation({
    mutationFn: async () => {
      if (n !== s.limiteDiario) await api.definirLimiteWhatsapp(corretorId, n);
      if (modo !== s.modo) await api.definirModoWhatsapp(corretorId, { modo, consentimento: consentimento || undefined });
    },
    onSuccess: () => {
      toast.success(modo === s.modo ? 'Limite salvo' : modo === 'PRODUCAO' ? 'Modo produção ligado' : 'Modo de teste ligado');
      aoFechar();
    },
    onError: (e) => toast.error(mensagemErro(e)),
    onSettled: () => ['whatsapp-conexao', 'conexoes', 'automacoes', 'whatsapp-corretoras'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] })),
  });
  const opcoes: { valor: ModoWhatsapp; nome: string; descricao: string }[] = [
    { valor: 'TESTE', nome: 'Modo de teste', descricao: 'Nada sai sozinho. O cliente só recebe quando alguém clica em “Enviar pelo WhatsApp” na ficha dele.' },
    { valor: 'PRODUCAO', nome: 'Modo produção', descricao: 'Cada novo aceite confirmado recebe o primeiro contato sozinho. Leads anteriores ficam de fora.' },
  ];
  return (
    <Dialog open onOpenChange={(a) => !a && aoFechar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Modo e limite de envio</DialogTitle>
          <DialogDescription>Vale para o primeiro contato automático desta corretora.</DialogDescription>
        </DialogHeader>
        <form id="f-modo" className="space-y-4" onSubmit={(e) => (e.preventDefault(), salvar.mutate())}>
          <RadioGroup value={modo} onValueChange={(v) => setModo(v as ModoWhatsapp)} aria-label="Modo de envio">
            {opcoes.map((o) => (
              <label key={o.valor} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-accent/50 has-disabled:cursor-not-allowed has-disabled:opacity-60">
                <RadioGroupItem value={o.valor} className="mt-0.5" disabled={o.valor === 'PRODUCAO' && !!s.bloqueioProducao && s.modo === 'TESTE'} />
                <span className="text-sm">
                  <span className="font-medium">{o.nome}</span>
                  <span className="mt-0.5 block text-muted-foreground">{o.descricao}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
          {s.bloqueioProducao && <p className="rounded-lg bg-warning-soft p-3 text-sm">Modo produção: {s.bloqueioProducao}</p>}
          {ligando && (
            <label className="flex items-start gap-3 rounded-lg bg-muted/50 p-3 text-sm">
              <Checkbox checked={consentimento} onCheckedChange={(v) => setConsentimento(v === true)} className="mt-0.5" />
              <span>Confirmo que os clientes contatados pediram informações e autorizaram o contato pelo WhatsApp.</span>
            </label>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="wa-limite">Primeiros contatos por dia</Label>
            <Input id="wa-limite" type="number" inputMode="numeric" min={1} max={200} value={limite} onChange={(e) => setLimite(e.target.value)} className="w-28" aria-invalid={!limiteValido} />
            <p className="text-xs text-muted-foreground">O que passar do limite espera na fila e sai no dia seguinte, se tiver menos de 24 horas. Valores altos aumentam o risco de bloqueio do número.</p>
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" form="f-modo" disabled={salvar.isPending || !limiteValido || (ligando && !consentimento) || (modo === s.modo && n === s.limiteDiario)}>
            {salvar.isPending && <Loader2 className="animate-spin" />} {ligando ? 'Ligar modo produção' : 'Salvar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function useSalvar<T>(fn: () => Promise<T>, corretorId: string, aoFechar: () => void, msg: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['conexoes', corretorId] });
      qc.invalidateQueries({ queryKey: ['automacoes', corretorId] });
      toast.success(msg);
      aoFechar();
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
}

function DialogoPortal({ aberto, aoFechar, corretorId, contaAtual }: { aberto: boolean; aoFechar: () => void; corretorId: string; contaAtual: string | null }) {
  const [usuario, setUsuario] = useState(contaAtual ?? '');
  const [senha, setSenha] = useState('');
  const salvar = useSalvar(() => api.salvarCredenciaisPortal(corretorId, { usuario, senha }), corretorId, aoFechar, 'Credenciais salvas com segurança');
  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && aoFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Credenciais do Portal GO</DialogTitle>
          <DialogDescription>A senha é cifrada no servidor (AES-256-GCM) e nunca volta para o navegador.</DialogDescription>
        </DialogHeader>
        <form id="f-portal" className="space-y-3" onSubmit={(e) => (e.preventDefault(), salvar.mutate())}>
          <div className="space-y-1.5">
            <Label htmlFor="pg-u">Usuário do portal</Label>
            <Input id="pg-u" autoComplete="off" value={usuario} onChange={(e) => setUsuario(e.target.value)} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pg-s">Senha</Label>
            <Input id="pg-s" type="password" autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} required />
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" form="f-portal" disabled={salvar.isPending || !usuario || !senha}>
            {salvar.isPending && <Loader2 className="animate-spin" />} Salvar credenciais
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DialogoWhatsapp({ aberto, aoFechar, corretorId, atual }: { aberto: boolean; aoFechar: () => void; corretorId: string; atual: ConexaoWhatsapp }) {
  const emUso = MODOS.find((m) => m.valor === atual.provedor)?.valor ?? 'meta';
  const [modo, setModo] = useState<(typeof MODOS)[number]['valor']>(atual.configurado ? emUso : 'baileys');
  const [f, setF] = useState({ phoneNumberId: atual.phoneNumberId ?? '', wabaId: atual.wabaId ?? '', segredo: '', modeloPadrao: atual.modeloPadrao ?? 'lead_boas_vindas_empreendimento', phoneNumberId360: atual.phoneNumberId360 ?? '' });
  // O segredo só pode ficar em branco quando a API escolhida é a que já está funcionando.
  const mantem = atual.configurado && modo === emUso;
  const salvar = useSalvar(
    () =>
      api.salvarWhatsapp(
        corretorId,
        modo === 'meta'
          ? { provedor: modo, phoneNumberId: f.phoneNumberId, wabaId: f.wabaId, modeloPadrao: f.modeloPadrao, accessToken: f.segredo || undefined }
          : modo === '360dialog'
            ? { provedor: modo, phoneNumberId: f.phoneNumberId360 || undefined, chaveApi: f.segredo || undefined }
            : { provedor: modo },
      ),
    corretorId,
    aoFechar,
    'Modo de envio salvo',
  );
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const dicaSegredo = <span className="font-normal text-muted-foreground">{mantem ? '(deixe em branco para manter o atual)' : '(em branco usa o já salvo, se houver)'}</span>;
  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && aoFechar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Como enviar pelo WhatsApp</DialogTitle>
          <DialogDescription>Dá para trocar quando quiser. As credenciais de cada API continuam salvas, cifradas no servidor.</DialogDescription>
        </DialogHeader>
        <form id="f-wa" className="space-y-4" onSubmit={(e) => (e.preventDefault(), salvar.mutate())}>
          <RadioGroup value={modo} onValueChange={(v) => (setModo(v as typeof modo), setF((x) => ({ ...x, segredo: '' })))} aria-label="Modo de envio">
            {MODOS.map((m) => (
              <label key={m.valor} className="flex cursor-pointer items-start gap-3 rounded-lg border p-3 has-data-[state=checked]:border-primary has-data-[state=checked]:bg-accent/50">
                <RadioGroupItem value={m.valor} className="mt-0.5" />
                <span className="text-sm">
                  <span className="font-medium">{m.nome}</span>
                  <span className="mt-0.5 block text-muted-foreground">{m.descricao}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
          {modo === 'meta' && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="wa-pn">Phone Number ID</Label>
                <Input id="wa-pn" inputMode="numeric" value={f.phoneNumberId} onChange={set('phoneNumberId')} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wa-waba">WhatsApp Business Account ID</Label>
                <Input id="wa-waba" inputMode="numeric" value={f.wabaId} onChange={set('wabaId')} required />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="wa-tk">Token de acesso permanente {dicaSegredo}</Label>
                <Input id="wa-tk" type="password" autoComplete="off" value={f.segredo} onChange={set('segredo')} />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="wa-mod">Nome do modelo aprovado (template) para a 1ª mensagem</Label>
                <Input id="wa-mod" value={f.modeloPadrao} onChange={set('modeloPadrao')} />
              </div>
            </div>
          )}
          {modo === '360dialog' && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="wa-360">Chave da API (D360-API-KEY) {dicaSegredo}</Label>
                <Input id="wa-360" type="password" autoComplete="off" value={f.segredo} onChange={set('segredo')} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wa-360pn">Phone Number ID</Label>
                <Input id="wa-360pn" inputMode="numeric" value={f.phoneNumberId360} onChange={set('phoneNumberId360')} />
                <p className="text-xs text-muted-foreground">Necessário para as respostas dos clientes aparecerem no painel.</p>
              </div>
            </div>
          )}
          {modo === 'baileys' ? (
            <p className="text-xs text-muted-foreground">Depois de salvar, conecte o número em “Conectar número”. O modo de teste continua valendo até o modo produção ser ligado.</p>
          ) : modo === 'assistido' ? (
            <p className="text-xs text-muted-foreground">O aviso chega no Telegram, com um botão que abre a mensagem pronta, e no sino do painel. A corretora confere, envia e toca em “Já enviei”.</p>
          ) : (
            <p className="text-xs text-muted-foreground">A primeira mensagem só sai com modelo aprovado pela Meta e com autorização do cliente. Se a conta for bloqueada, as mensagens passam para o envio assistido.</p>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" form="f-wa" disabled={salvar.isPending || (modo === 'meta' && (!f.phoneNumberId || !f.wabaId))}>
            {salvar.isPending && <Loader2 className="animate-spin" />} {modo === 'assistido' ? 'Usar envio assistido' : modo === 'baileys' ? 'Usar este WhatsApp' : 'Salvar e verificar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DialogoTelegram({ aberto, aoFechar, corretorId, atual }: { aberto: boolean; aoFechar: () => void; corretorId: string; atual: { chatId: string | null; ativo: boolean; eventos: EventoTelegram[]; configurado: boolean } }) {
  const [botToken, setToken] = useState('');
  const [chatId, setChat] = useState(atual.chatId ?? '');
  const [ativo, setAtivo] = useState(atual.ativo || !atual.configurado);
  const [eventos, setEventos] = useState<EventoTelegram[]>(atual.eventos.length ? atual.eventos : ['NOVO_LEAD', 'ERRO', 'SESSAO_EXPIRADA']);
  const salvar = useSalvar(() => api.salvarTelegram(corretorId, { botToken: botToken || undefined, chatId, ativo, eventos }), corretorId, aoFechar, 'Telegram configurado');
  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && aoFechar()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Notificações pelo Telegram</DialogTitle>
          <DialogDescription>Crie um bot com o @BotFather, adicione-o ao chat/grupo e informe o token e o ID do chat.</DialogDescription>
        </DialogHeader>
        <form id="f-tg" className="space-y-3" onSubmit={(e) => (e.preventDefault(), salvar.mutate())}>
          <div className="space-y-1.5">
            <Label htmlFor="tg-tk">Token do bot {atual.configurado && <span className="font-normal text-muted-foreground">(em branco = manter)</span>}</Label>
            <Input id="tg-tk" type="password" autoComplete="off" value={botToken} onChange={(e) => setToken(e.target.value)} required={!atual.configurado} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tg-chat">ID do chat</Label>
            <Input id="tg-chat" value={chatId} onChange={(e) => setChat(e.target.value)} placeholder="-1001234567890" required />
          </div>
          <label className="flex items-center gap-3 text-sm font-medium">
            <Switch checked={ativo} onCheckedChange={setAtivo} /> Enviar notificações
          </label>
          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Quais acontecimentos geram notificação</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {EVENTOS.map((ev) => (
                <label key={ev.chave} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={eventos.includes(ev.chave)} onCheckedChange={(v) => setEventos((xs) => (v ? [...xs, ev.chave] : xs.filter((x) => x !== ev.chave)))} />
                  {ev.rotulo}
                </label>
              ))}
            </div>
          </fieldset>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button type="submit" form="f-tg" disabled={salvar.isPending || !chatId || (!atual.configurado && !botToken)}>
            {salvar.isPending && <Loader2 className="animate-spin" />} Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DialogoMensagemTeste({ aberto, aoFechar, corretorId }: { aberto: boolean; aoFechar: () => void; corretorId: string }) {
  const [tel, setTel] = useState('');
  const e164 = telefoneE164(tel);
  const enviar = useMutation({
    mutationFn: () => api.mensagemTesteWhatsapp(corretorId, e164!),
    onSuccess: (r) => {
      aviso(r);
      if (r.ok) aoFechar();
    },
    onError: (e) => toast.error(mensagemErro(e)),
  });
  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && aoFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enviar mensagem de teste</DialogTitle>
          <DialogDescription>Envia um modelo aprovado do corretor, com dados fictícios, para um número que tenha autorizado o contato.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="wa-tel">Telefone de destino</Label>
          <Input id="wa-tel" inputMode="tel" value={tel} onChange={(e) => setTel(e.target.value)} placeholder="(71) 99999-0000" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Button onClick={() => enviar.mutate()} disabled={!e164 || enviar.isPending}>
            {enviar.isPending ? <Loader2 className="animate-spin" /> : <Send />} Enviar teste
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DialogoHistorico({ aberto, aoFechar, corretorId }: { aberto: boolean; aoFechar: () => void; corretorId: string }) {
  const q = useQuery({ queryKey: ['mensagens-whatsapp', corretorId], queryFn: () => api.mensagensWhatsapp(corretorId), enabled: aberto });
  return (
    <Dialog open={aberto} onOpenChange={(a) => !a && aoFechar()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Histórico de mensagens</DialogTitle>
          <DialogDescription>Mensagens automáticas preparadas e enviadas para os clientes deste corretor.</DialogDescription>
        </DialogHeader>
        <div className="max-h-[60vh] overflow-y-auto scroll-thin">
          {q.isLoading ? (
            <LinhasCarregando />
          ) : !q.data?.length ? (
            <Vazio titulo="Nenhuma mensagem ainda" />
          ) : (
            <ul className="divide-y">
              {q.data.map((m) => (
                <li key={m.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium">
                      {m.clienteNome ?? 'Cliente'} <span className="tabular font-normal text-muted-foreground">· {formatarTelefone(m.telefone)}</span>
                    </p>
                    <SeloMensagem status={m.status} />
                  </div>
                  <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{m.conteudo}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {m.enviadaEm ? `Enviada em ${formatarDataHora(m.enviadaEm)}` : `Preparada em ${formatarDataHora(m.criadaEm)}`}
                    {m.erro ? ` · ${m.erro}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
