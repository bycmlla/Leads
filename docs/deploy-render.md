# Deploy: Render e GitHub Pages

O backend, com o robô, fica no **Render** e usa o PostgreSQL que já existe. O frontend fica no **GitHub Pages**. Com os dois publicados, nada depende de computador ligado ou de painel aberto.

O [render.yaml](../render.yaml) descreve o backend para quem preferir **New → Blueprint**. Ele também traz um Static Site do Render, que só serve de alternativa ao GitHub Pages.

## 1. Backend: New → Web Service

| Campo | Valor |
|---|---|
| Name | `dione-crm-api` |
| Root Directory | `backend` |
| Language / Runtime | `Docker` |
| Dockerfile Path | `./Dockerfile` |
| Region | a mesma do PostgreSQL |
| Instance Type | `Standard` (2 GB), o plano em uso. O `Starter` (512 MB) aguenta só **um** corretor (seção 5). O plano gratuito dorme e interrompe as automações |
| Instances | `1` |
| Pre-Deploy Command | `npx prisma migrate deploy` |
| Health Check Path | `/health` |
| Auto-Deploy | `Off` |
| Disk → Mount Path | `/var/data` |
| Disk → Size | `5 GB` |

O runtime é Docker porque a imagem já traz o Chromium com as bibliotecas de sistema, o Poppler e o OCR em português. Docker continua dispensável na sua máquina.

Variáveis de ambiente:

| Variável | Valor |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | URL do PostgreSQL existente |
| `JWT_SECRET` | 64 caracteres hexadecimais (comando abaixo) |
| `APP_ENCRYPTION_KEY` | outros 64 caracteres hexadecimais |
| `CORS_ORIGINS` | `https://<usuário>.github.io`: só o domínio, **sem** o nome do repositório e sem barra no final |
| `PUBLIC_API_URL` | endereço desta API, sem barra no final |
| `PORTAL_URL` | URL de login do Portal GO |
| `STORAGE_DIR` | `/var/data` |
| `AUTOMACOES_ATIVAS` | `true` |
| `PORTAL_ACOES_REAIS` | `false` até a validação |
| `WHATSAPP_ENVIO_REAL` | `true` para o envio automático aos clientes. Com `false`, o modo produção fica bloqueado e nada sai sozinho |
| `WHATSAPP_TESTE_NUMERO` | número que **recebe** o teste de envio, com DDI e DDD (ex.: `+5571999999999`). Não é o número que envia: esse é o conectado em **Meu WhatsApp** |
| `RESEND_API_KEY`, `EMAIL_REMETENTE` | alertas por e-mail quando o WhatsApp cai ([integracoes.md](integracoes.md), seção 3) |
| `PAINEL_URL` | endereço do painel, **com** o nome do repositório: `https://<usuário>.github.io/<repositório>`. É o botão dos e-mails |
| `ALERTA_EMAILS` | opcional: outros e-mails que recebem os alertas, separados por vírgula |
| `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` | quando configurar a API da Meta |
| `WHATSAPP_WEBHOOK_SEGREDO` | só com a 360dialog: 64 caracteres hexadecimais |
| `LINK_PREVIA_URL` | opcional: domínio da corretora apontado para esta API, para o link mostrar a foto do empreendimento ([integracoes.md](integracoes.md), seção 3) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | painel do Cloudinary → *API Keys*. O *Cloud name* identifica a conta e não é o nome da chave (que costuma ser `Root`). Sem elas, o painel só aceita imagens já publicadas no Cloudinary, pelo endereço |
| `CLOUDINARY_PASTA` | opcional: pasta das imagens dos empreendimentos (padrão `empreendimentos`) |
| `NODE_HEAP_MB` | opcional: memória máxima do JavaScript, em MB (padrão `768`). No plano de 512 MB, use `256` (seção 5) |

`PORT` é definida pelo Render. Para gerar cada chave:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Guarde a `APP_ENCRYPTION_KEY`: sem ela, as credenciais cadastradas no painel e a sessão do WhatsApp não podem mais ser lidas. Uma credencial cadastrada na sua máquina usa a chave local; para reaproveitá-la em produção a chave precisa ser a mesma. O mais simples é cadastrar as credenciais já em produção.

## 2. Frontend: GitHub Pages

O fluxo [pages.yml](../.github/workflows/pages.yml) testa, compila e publica. Roda sozinho a cada push na `main` que mude o painel, ou quando alguém manda. O backend não acompanha (Auto-Deploy `Off`): se a mudança envolve os dois, faça o deploy no Render logo depois do push. Até lá, as telas novas não respondem.

1. No GitHub: **Settings → Pages → Source: GitHub Actions**. Em repositório privado, o Pages exige um plano pago do GitHub.
2. **Settings → Secrets and variables → Actions → Variables**: crie `VITE_API_URL` com o endereço https da API, sem barra no final.
3. **Actions → Publicar frontend (GitHub Pages) → Run workflow**.

O painel abre em `https://<usuário>.github.io/<repositório>/` e a administração em `…/<repositório>/admin/login`. O site é público, mas não traz dados nem segredos: tudo vem da API depois do login.

Para conferir o mesmo build na sua máquina, no PowerShell: `$env:VITE_BASE='/Leads/'; npm run build; npm run preview`. Depois feche o terminal, para a variável não afetar o próximo build.

### Alternativa: Static Site no Render

| Campo | Valor |
|---|---|
| Name | `dione-crm` |
| Root Directory | `frontend` |
| Build Command | `npm ci && npm run build` |
| Publish Directory | `dist` |
| Auto-Deploy | `Off` |
| `VITE_DEMO_MODE` | `false` (ou `true` para publicar só a demonstração) |
| `VITE_API_URL` | endereço da API, sem barra no final |

Em **Redirects/Rewrites**: Source `/*`, Destination `/index.html`, Action `Rewrite`.

As variáveis `VITE_*` entram no build: depois de alterá-las, publique de novo. Não coloque segredos nelas.

## 3. Ordem
0. O Pre-Deploy aplica as migrações pendentes. Quem já usa o banco pela máquina local aplica com `npm run db:migrate`.
1. Crie o backend e espere `/ready` responder `{"ok":true,"banco":true}`.
2. Publique o frontend com a URL da API.
3. Preencha `CORS_ORIGINS` no backend com a URL do frontend.
4. No Shell do backend, crie o administrador: `npm run admin:criar -- --nome "Nome" --email "email"`.
5. Siga [integracoes.md](integracoes.md).

## 4. O que saber antes
- **Books**: os dados dos 55 books já estão no banco, e as mensagens funcionam sem os PDFs. Os arquivos não vão para o git; para abri-los pelo painel, envie-os na tela Empreendimentos.
- **Um robô por vez**: com o servidor no ar, rode o backend da sua máquina com `AUTOMACOES_ATIVAS=false`. Isso também evita que os dois disputem a mesma conexão do WhatsApp.
- **WhatsApp conectado**: a sessão fica no banco, então deploy e reinício não pedem novo QR Code. O indicador passa alguns segundos em "Reconectando".
- **Imagens dos empreendimentos** ficam no Cloudinary. O banco guarda só o endereço e os dados da imagem (tamanho, ordem, se vai no WhatsApp); nada vai para o repositório. A imagem antiga, de antes do Cloudinary, ainda fica no disco do servidor e só é usada enquanto o empreendimento não tiver imagens no Cloudinary.
- **Links do site**: depois do deploy (que aplica as migrations), rode `npm run emp:links` com a `DATABASE_URL` de produção. Sem argumentos ele só mostra o que faria: associados, pendentes (com sugestão) e não encontrados. `npm run emp:links -- --aplicar` grava. Um nome em dúvida é confirmado com `--confirmar=<slug-do-site>:<slug-do-cadastro>`. Link já gravado nunca é trocado.
- **Disco**: serviço com disco tem uma única instância e fica alguns segundos fora do ar a cada deploy. As automações voltam sozinhas.
- **Logs**: a aba **Logs** do serviço no Render mostra cada passo do robô (`[robo …] estado`, `oferta-signalr`, `aceite`, `grade-lida` a cada minuto), sem senhas. As linhas `[aceite]` trazem o horário e o **nome** de cada lead aceito: dê acesso aos logs só a quem pode ver clientes. O histórico permanente fica no painel, em **Monitoramento**, **Histórico de atividades** e **Logs técnicos**.
- **Memória**: a linha `[memoria]`, a cada 5 min, mostra o total, o servidor e o navegador (seção 5).
- **Encerramento**: no deploy o Render envia SIGTERM. O backend para as automações, libera o controle no banco e encerra em até 25 s.
- **Ainda não testado**: a imagem Docker não foi construída nesta máquina (não há Docker) e o OCR em Linux não foi comparado com o do Windows. No primeiro envio de book em produção, confira os dados antes de aprovar.

## 5. Memória

Com o Standard (2 GB) o JavaScript do servidor pode usar até 768 MB (`NODE_HEAP_MB`, no Dockerfile). A vigilância lê o limite do contêiner sozinha, então os avisos de 80% e 88% passam a valer sobre 2 GB. O que segue foi medido no plano de 512 MB e continua valendo.

### Medições no Starter (512 MB)

Medido em 19/12/2026 no Portal GO real, em somente leitura, no Windows. No Linux do Render os números mudam um pouco: vale o que a linha `[memoria]` mostrar.

| | Antes | Depois |
|---|---|---|
| Navegador em espera | 182–194 MB | 122–127 MB |
| Navegador lendo a lista (a cada minuto) | 304–357 MB | 189–193 MB |
| Servidor (Node), sem o robô | 184 MB + processo do esbuild | cerca de 120 MB |

**WhatsApp por QR Code** (medido em 25/12/2026, no Windows, servidor compilado e limite de 256 MB): o servidor foi de 155 MB para 177 MB com a conexão aberta, **cerca de 22 MB a mais**. Não abre navegador, e a biblioteca só é carregada quando há um WhatsApp para conectar. Durante um envio há ainda a imagem, de até 5 MB cada, por alguns segundos.

Somando com o navegador, um corretor em 512 MB fica perto de 300 MB em espera e 370 MB na leitura da lista. Cabe, com pouca folga. Nesse plano, defina `NODE_HEAP_MB=256`: com o padrão de 768 MB, o Node pode passar do que a máquina tem antes de começar a economizar.

O que foi feito:
- **Um navegador por corretor, no máximo duas páginas**: a principal, sempre aberta, que recebe e aceita os leads, e uma aba temporária para lista e fichas. A aba é fechada ao terminar porque isso devolve a memória dela; mantê-la aberta custa mais.
- **Não são carregados** imagens, vídeos, fontes e o assistente de IA de terceiros do portal (`platform.docana.com`, 14 MB de JavaScript por página). Na lista, a formatação também não.
- **Sem processos acumulados**: navegador que não fecha em 10 s é encerrado à força, sobras de uma queda são encerradas antes de abrir outro, e o `tini` recolhe processos terminados.
- **JavaScript compilado** em produção, sem `tsx`.
- **Vigilância**: mede o contêiner inteiro a cada 20 s. Acima de 80% avisa no log. Acima de 88% em duas medições seguidas, reabre só o navegador, nunca durante uma oferta e no máximo a cada 15 min. Ele fica alguns segundos fora; uma oferta que chegar nesse intervalo é procurada na lista quando ele volta.

Limites dos 512 MB:
- **Mais de um corretor** com o robô ligado: cada um precisa do próprio navegador. Use o Standard.
- **Enviar books em PDF** pelo painel roda a leitura de imagens (OCR) no mesmo servidor e pode estourar a memória. Faça pela sua máquina ou com o robô pausado.

## 6. Monitor externo

Se o servidor inteiro cair, ele não consegue avisar ninguém. Quem avisa é o GitHub: o fluxo [monitor-backend.yml](../.github/workflows/monitor-backend.yml) consulta `/ready` a cada 5 minutos.

- **Na queda** (três tentativas, com 30 s entre elas): abre uma issue "Backend fora do ar" e manda **um** e-mail por pessoa. Não repete enquanto a issue estiver aberta.
- **Na volta**: fecha a issue e manda outro e-mail.
- O banco fora do ar também conta como queda.

**Configurar.** Em **Settings → Secrets and variables → Actions**:

| Onde | Nome | Valor |
|---|---|---|
| Variables | `VITE_API_URL` | endereço da API; é a mesma variável da publicação do painel |
| Variables | `EMAIL_REMETENTE` | o mesmo do servidor |
| Secrets | `RESEND_API_KEY` | o mesmo do servidor |
| Secrets | `ALERTA_EMAILS` | quem recebe, separados por vírgula |

O monitor começa a rodar assim que o arquivo chega à branch principal, desde que `VITE_API_URL` exista. Sem os dados de e-mail, ele só abre a issue, e o GitHub avisa quem acompanha o repositório. Para conferir na hora: **Actions → Monitorar o backend → Run workflow**.

**Limites:**
- O horário do GitHub não é exato. Em momentos de pico a consulta pode atrasar vários minutos ou ser pulada.
- Em repositório **público**, o GitHub desliga fluxos agendados depois de 60 dias sem atividade. Ele avisa por e-mail, e basta religar em **Actions**.
- Em repositório **privado**, cada consulta gasta minutos do plano: a cada 5 minutos são cerca de 8.600 por mês, acima do gratuito. Troque o `cron` para `*/30 * * * *`.

Para um aviso mais rápido ou sem esses limites, um serviço como o UptimeRobot faz o mesmo: basta apontar para `https://<api>/ready`. Para desligar o do GitHub: **Actions → Monitorar o backend → ⋯ → Disable workflow**.
