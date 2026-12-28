/**
 * Monitor externo do backend (roda no GitHub Actions: .github/workflows/monitor-backend.yml).
 *
 * A issue aberta com a etiqueta "monitor-backend" é a memória entre uma execução e outra: enquanto ela existir, a queda
 * já foi avisada e nada se repete. O próprio GitHub também avisa por e-mail quem acompanha o repositório.
 * Falha no envio do e-mail não derruba a execução; a próxima tenta de novo enquanto o servidor estiver fora.
 */
const env = process.env;
const alvo = (env.ALVO ?? '').trim().replace(/\/+$/, '');
const github = env.GITHUB_API_URL || 'https://api.github.com';
const resend = env.RESEND_API_URL || 'https://api.resend.com';
const TENTATIVAS = 3;
const ESPERA_MS = Number(env.ESPERA_MS || 30_000);
const ETIQUETA = 'monitor-backend';
const PENDENTE = '<!-- email: pendente -->';
const ENVIADO = '<!-- email: enviado -->';

const quando = (d = new Date()) => {
  const f = (o) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Bahia', ...o }).format(d);
  return `${f({ dateStyle: 'short' })}, às ${f({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`;
};

/** Três tentativas espaçadas: um deploy, que tira o serviço do ar por segundos, não gera alerta. */
async function consultar() {
  let motivo = '';
  for (let i = 1; i <= TENTATIVAS; i++) {
    try {
      const r = await fetch(`${alvo}/ready`, { signal: AbortSignal.timeout(60_000), redirect: 'error' });
      const corpo = await r.json().catch(() => null);
      if (r.ok && corpo?.ok === true) return null;
      motivo = corpo?.banco === false ? 'O servidor respondeu, mas está sem acesso ao banco de dados.' : `O servidor respondeu com o código ${r.status}.`;
    } catch (e) {
      motivo = e.name === 'TimeoutError' ? 'O servidor não respondeu em 60 segundos.' : 'Não foi possível conectar ao servidor.';
    }
    console.log(`Tentativa ${i}/${TENTATIVAS}: ${motivo}`);
    if (i < TENTATIVAS) await new Promise((ok) => setTimeout(ok, ESPERA_MS));
  }
  return motivo;
}

async function gh(metodo, caminho, corpo) {
  const r = await fetch(`${github}/repos/${env.GITHUB_REPOSITORY}${caminho}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'monitor-backend' },
    body: corpo && JSON.stringify(corpo),
    signal: AbortSignal.timeout(30_000),
  });
  if (!r.ok) throw new Error(`GitHub respondeu ${r.status} em ${metodo} ${caminho.split('?')[0]}`);
  return r.json();
}

/** true = enviado (ou não configurado, e então não há o que repetir). */
async function email(chave, assunto, paragrafos) {
  const para = (env.ALERTA_EMAILS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (!env.RESEND_API_KEY || !env.EMAIL_REMETENTE || !para.length) {
    console.log('::warning::E-mail não configurado (RESEND_API_KEY, EMAIL_REMETENTE e ALERTA_EMAILS). O aviso ficou só na issue.');
    return true;
  }
  let tudo = true;
  for (const [i, destino] of para.entries()) {
    // Um por pessoa: ninguém vê o endereço dos outros. A chave impede repetição se esta execução for refeita.
    const r = await fetch(`${resend}/emails`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `${env.GITHUB_REPOSITORY}/${chave}/${i}` },
      body: JSON.stringify({ from: env.EMAIL_REMETENTE, to: [destino], subject: assunto, text: `${paragrafos.join('\n\n')}\n\nAviso automático do monitor externo do Dione CRM` }),
      signal: AbortSignal.timeout(30_000),
    }).catch(() => null);
    if (!r?.ok) {
      tudo = false;
      console.log(`::error::O Resend não aceitou o e-mail ${i + 1} de ${para.length} (${r ? `código ${r.status}` : 'sem resposta'}).`);
    }
  }
  return tudo;
}

if (!/^https:\/\//.test(alvo) && !env.ESPERA_MS) throw new Error('ALVO precisa ser o endereço https do backend.');
const motivo = await consultar();
const [aberta] = await gh('GET', `/issues?state=open&labels=${ETIQUETA}&per_page=1`);

if (motivo) {
  let issue = aberta;
  if (!issue) {
    issue = await gh('POST', '/issues', { title: 'Backend fora do ar', labels: [ETIQUETA], body: `Detectado em ${quando()} pelo monitor externo. ${motivo}\n\nEsta issue fecha sozinha quando o servidor voltar. Enquanto estiver aberta, o aviso não se repete.\n\n${PENDENTE}` });
    console.log('Queda registrada.');
  }
  if (issue.body?.includes(PENDENTE)) {
    const desde = issue.body.match(/Detectado em (.+?) pelo monitor/)?.[1] ?? quando();
    const ok = await email(`queda-${issue.number}`, '⚠️ O servidor do Dione CRM está fora do ar', [
      `O monitor externo não conseguiu acessar o servidor em ${desde}. ${motivo}`,
      'Enquanto isso o painel não abre, novos leads não são aceitos e nenhuma mensagem automática sai.',
      'O que fazer: abra o serviço no painel do Render e veja os eventos e os logs. Você receberá outro e-mail quando o servidor voltar.',
    ]);
    if (ok) await gh('PATCH', `/issues/${issue.number}`, { body: issue.body.replace(PENDENTE, ENVIADO) });
  } else console.log('Continua fora do ar; já avisado.');
} else if (aberta) {
  await email(`volta-${aberta.number}`, '✅ O servidor do Dione CRM voltou', [`O servidor voltou a responder em ${quando()}. As automações retomam sozinhas.`]);
  await gh('POST', `/issues/${aberta.number}/comments`, { body: `Voltou a responder em ${quando()}.` });
  await gh('PATCH', `/issues/${aberta.number}`, { state: 'closed', state_reason: 'completed' });
  console.log('Servidor de volta; aviso encerrado.');
} else console.log('Tudo certo.');
