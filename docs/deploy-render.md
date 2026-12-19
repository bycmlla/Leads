# Deploy no Render

São dois serviços no mesmo repositório, usando o PostgreSQL que já existe. O [render.yaml](../render.yaml) descreve a mesma configuração para quem preferir **New → Blueprint**. Use um caminho ou o outro, não os dois.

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
| `CORS_ORIGINS` | endereço do frontend, sem barra no final |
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

## 2. Frontend: New → Static Site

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
1. Crie o backend e espere `/ready` responder `{"ok":true,"banco":true}`.
2. Crie o frontend com a URL da API.
3. Preencha `CORS_ORIGINS` no backend com a URL do frontend.
4. No Shell do backend, crie o administrador: `npm run admin:criar -- --nome "Nome" --email "email"`.
5. Siga [integracoes.md](integracoes.md).

## 4. O que saber antes
- **Books**: os dados dos 55 books já estão no banco, e as mensagens funcionam sem os PDFs. Os arquivos não vão para o git; para abri-los pelo painel, envie-os na tela Empreendimentos.
- **Disco**: serviço com disco tem uma única instância e fica alguns segundos fora do ar a cada deploy. As automações voltam sozinhas.
- **Logs**: a aba **Logs** do serviço no Render mostra cada passo do robô (`[robo …] estado`, `oferta-signalr`, `aceite`, `grade-lida` a cada minuto), sem senhas nem dados de clientes. O histórico permanente fica no painel, em **Monitoramento**, **Histórico de atividades** e **Logs técnicos**.
- **Encerramento**: no deploy o Render envia SIGTERM. O backend para as automações, libera o controle no banco e encerra em até 25 s.
- **Ainda não testado**: a imagem Docker não foi construída nesta máquina (não há Docker) e o OCR em Linux não foi comparado com o do Windows. No primeiro envio de book em produção, confira os dados antes de aprovar.
