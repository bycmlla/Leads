# Dione CRM

Sistema web de atendimento de leads imobiliários da CodeIn. O **frontend** é o painel da corretora e da administração. O **backend** reúne a API, as automações do Portal GO (Moura Dubeux), o WhatsApp, o Telegram e a leitura dos books, sobre um único PostgreSQL.

```
frontend/   React + Vite + TypeScript + Tailwind + shadcn/ui
backend/    Node.js + TypeScript + Express + Prisma + Playwright (API e automações no mesmo processo)
docs/       guias
render.yaml referência para o deploy no Render
.github/    publicação do frontend no GitHub Pages e monitor externo do backend
```

| Guia | Conteúdo |
|---|---|
| [docs/integracoes.md](docs/integracoes.md) | Primeiro acesso, Portal GO, WhatsApp, Telegram e liberação das ações reais |
| [docs/whatsapp-alternativas.md](docs/whatsapp-alternativas.md) | Bloqueio 131031, provedores comparados, custos, riscos e a decisão adotada |
| [docs/deploy-render.md](docs/deploy-render.md) | Backend no Render, frontend no GitHub Pages, memória e monitor externo |
| [docs/banco-de-dados.md](docs/banco-de-dados.md) | Tabelas, regras e migrações |
| [docs/portal-go.md](docs/portal-go.md) | O que se sabe do portal e o que falta confirmar |

## Rodar localmente

Requisito: Node.js 22 ou superior. Docker não é necessário.

```bash
# Painel: http://localhost:5174
cd frontend
npm install
npm run dev
```

```bash
# API: http://localhost:3000 (dispensável no modo demonstração)
cd backend
npm install
npx playwright install chromium
npm run dev
```

O backend lê `backend/.env` (modelo em `backend/.env.example`). O frontend lê `frontend/.env` (modelo em `frontend/.env.example`).

> `npm run dev` no backend usa o banco do `.env`, que é o banco real. Para experimentar sem tocar nele, use `npm run dev:banco-local`: sobe um PostgreSQL temporário, vazio, apagado ao encerrar.

### O que aparece no terminal do backend

| Linha | Significado |
|---|---|
| `[servidor] …` | Início, encerramento e travas de segurança |
| `[automacoes] …` | Situação do robô de cada corretor: escrita quando muda e a cada 5 minutos |
| `[aceite] Lead aceito às 15:04 - Nome` | Aceite confirmado pelo portal, seguido da lista do dia. A lista também sai quando o robô liga |
| `[robo …] …` | Cada passo no Portal GO: entrada, leitura da lista, oferta, aceite |
| `[api] GET /api/leads 200 35ms` | Cada chamada do painel. 200 = certo, 4xx = recusado, 5xx = erro |

O robô trabalha sem abrir janela. Só para investigar um problema, `PLAYWRIGHT_HEADLESS=false` em `backend/.env` mostra o navegador na tela; nesse caso ele não pode ser fechado. Erros do frontend aparecem no console do navegador (F12).

## Modo demonstração e modo real

| `frontend/.env` | Comportamento |
|---|---|
| `VITE_DEMO_MODE=true` | Dados fictícios guardados só no navegador. Nenhuma chamada de rede, nenhum login real, nenhum envio. |
| `VITE_DEMO_MODE=false` | Usa a API em `VITE_API_URL`. Se ela estiver fora do ar, aparece "Backend desconectado", nunca dados fictícios. |

Reinicie o `npm run dev` depois de alterar.

A tela principal (`/login`) contém somente o login e a senha da corretora. O acesso administrativo fica em `/admin/login`, sem link na tela pública. Cada entrada aceita apenas o seu perfil, validado também pela API.

Acessos da demonstração (digite as credenciais no formulário correspondente):

| Perfil | Endereço local | Login (e-mail) | Senha |
|---|---|---|---|
| Dione Menezes | http://localhost:5174/login | `dione@demo.dione` | `Dione@2026!` |
| Administrador | http://localhost:5174/admin/login | `admin@demo.codein` | `demo` |

Dione Menezes é a única corretora inicial da demonstração. A atualização remove o cadastro fictício de Rafael e reúne os clientes de exemplo na carteira dela, preservando anotações, configurações e senhas personalizadas. Essas credenciais são fictícias e não criam usuários no banco real. No modo real, use os acessos cadastrados pela administração.

## Perfis

- **Corretora**: Visão geral, Clientes, Atendimentos, Mensagens, Meu WhatsApp e Meu perfil, só com os próprios dados.
- **Administrador**: tudo, mais "Visualizar como corretor".

A permissão é verificada no backend em todas as rotas. Login e logout da corretora não ligam nem desligam automações: elas pertencem ao servidor e são controladas pelo administrador.

## Travas de segurança

| Variável (backend) | Padrão | O que libera |
|---|---|---|
| `PORTAL_ACOES_REAIS` | `false` | Ficar Online, aceitar leads e registrar o contato no Portal GO |
| `WHATSAPP_ENVIO_REAL` | `false` | O modo produção: mensagens automáticas a clientes, por qualquer provedor |

Com as travas desligadas o portal é acessado em somente leitura e nenhum cliente recebe mensagem automática. Elas só mudam no servidor, nunca pelo painel.

Além da trava, o WhatsApp começa em **modo de teste**: nada sai sozinho para clientes. Eles só recebem quando uma pessoa clica em **Enviar pelo WhatsApp** na ficha. O administrador liga o modo produção em **Conexões → WhatsApp → Modo e limite**, e só com a trava liberada.

Nunca versione `.env`, `.auth/`, `storage/`, `logs/`, `artifacts/`, `books/` e `data/` (já estão no `.gitignore`).

## Comandos do backend

| Comando | O que faz |
|---|---|
| `npm run dev` / `npm start` | API e automações (com recarga / sem recarga) |
| `npm run admin:criar -- --nome "Nome" --email "email"` | Cria um administrador e mostra a senha temporária uma vez |
| `npm run typecheck` / `npm run build` | Verifica tipos / gera o Prisma Client e verifica tipos |
| `npm test` | Todos os testes, em um PostgreSQL temporário (o banco real não é usado) |
| `npm run db:check`, `db:status`, `db:migrate`, `db:drift` | Conexão, situação, aplicação e conferência das migrações |
| `npm run books:atualizar` | Analisa, valida e importa os PDFs de `backend/books` |
| `npm run books:revisao` / `books:aprovar` | Exporta a revisão / aplica as aprovações |
| `npm run books:localizacao` | Mostra as correções de bairro e cidade conferidas nos books (`-- --aplicar` grava) |
| `npm run books:capas` | Mostra as capas dos books que podem virar imagem da mensagem (`-- --aplicar` grava) |
| `npm run whatsapp:previa` | Mostra a mensagem que seria gerada, sem enviar |
| `npm run whatsapp:simular` | Mostra o fluxo inteiro com banco temporário e WhatsApp simulado |
| `npm run whatsapp:diagnostico` | Situação da conta nas APIs oficiais, só leitura |
| `npm run test:conexao`, `test:baileys`, `test:cloudinary`, `test:envio` | Partes dos testes: conexão e alertas, envio pelo WhatsApp, imagens, fila |
| `npm run login`, `inspect`, `observe` | Investigação do portal com janela visível, em somente leitura |

Comandos do frontend: `npm run dev`, `npm run build`, `npm run typecheck`, `npm test`.

> No Git Bash, use `MSYS_NO_PATHCONV=1 npm run inspect -- /oportunidades/`, para que o caminho não seja convertido.
