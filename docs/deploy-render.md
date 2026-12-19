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
| Instance Type | `Standard` (2 GB). O Chromium não cabe com folga em 512 MB, e o plano gratuito dorme e interrompe as automações |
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
| `WHATSAPP_ENVIO_REAL` | `false` até a validação |
| `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` | quando configurar o WhatsApp |

`PORT` é definida pelo Render. Para gerar cada chave:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
Guarde a `APP_ENCRYPTION_KEY`: sem ela, as credenciais cadastradas no painel não podem mais ser lidas. Uma credencial cadastrada na sua máquina usa a chave local; para reaproveitá-la em produção a chave precisa ser a mesma. O mais simples é cadastrar as credenciais já em produção.

## 2. Frontend: GitHub Pages

O fluxo [pages.yml](../.github/workflows/pages.yml) testa, compila e publica. Ele só roda quando alguém manda.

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
- **Um robô por vez**: com o servidor no ar, rode o backend da sua máquina com `AUTOMACOES_ATIVAS=false`.
- **Imagens dos empreendimentos** ficam no disco do servidor. As cadastradas na sua máquina precisam ser enviadas de novo pelo painel publicado.
- **Disco**: serviço com disco tem uma única instância e fica alguns segundos fora do ar a cada deploy. As automações voltam sozinhas.
- **Logs**: a aba **Logs** do serviço no Render mostra cada passo do robô (`[robo …] estado`, `oferta-signalr`, `aceite`, `grade-lida` a cada minuto), sem senhas. As linhas `[aceite]` trazem o horário e o **nome** de cada lead aceito: dê acesso aos logs só a quem pode ver clientes. O histórico permanente fica no painel, em **Monitoramento**, **Histórico de atividades** e **Logs técnicos**.
- **Encerramento**: no deploy o Render envia SIGTERM. O backend para as automações, libera o controle no banco e encerra em até 25 s.
- **Ainda não testado**: a imagem Docker não foi construída nesta máquina (não há Docker) e o OCR em Linux não foi comparado com o do Windows. No primeiro envio de book em produção, confira os dados antes de aprovar.
