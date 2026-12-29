# Banco de dados

PostgreSQL 18 (Render) acessado com **Prisma ORM 7.10.1** pelo driver `pg` (`@prisma/adapter-pg`).
Schema: [prisma/schema.prisma](../backend/prisma/schema.prisma). Migrações: [prisma/migrations/](../backend/prisma/migrations/).

## Conexão
- Os comandos deste guia rodam na pasta `backend/`.
- A URL vem do `backend/.env` existente, na variável **`database_url`**. `DATABASE_URL` também é aceita, porque em servidores Linux o nome da variável diferencia maiúsculas de minúsculas. Ela é lida por [src/db/connection.ts](../backend/src/db/connection.ts) e nunca é exibida.
- TLS obrigatório, com certificado verificado (`rejectUnauthorized: true`). O CLI usa `sslmode=require`.
- Toda sessão abre com `timezone=UTC`.

## Datas e fuso horário
| Onde | Regra |
|---|---|
| Armazenamento | `timestamptz`, sempre em **UTC** |
| Exibição | **America/Sao_Paulo**, por `formatarDataHora()` em [src/lib/time.ts](../backend/src/lib/time.ts) |
| Datas do portal ("28/11/2026 09:13") | `parseDataHoraPortal()` converte o horário de Brasília para UTC |
| Agenda recorrente (`agendamentos_funcionamento`, `excecoes_agenda`) | Exceção intencional: guarda a **hora de parede** (`time`) junto com o fuso do corretor, porque "08:00 às 18:00" é uma hora local que se repete |
| Agregação diária (`consumo_whatsapp.dia`) | Data em UTC |

## Tabelas (36)

| Domínio | Tabela | Finalidade |
|---|---|---|
| Usuários e corretores | `usuarios` | Pessoas que acessam o sistema (papel, hash de senha para o futuro frontend) |
| | `corretores` | **Unidade de isolamento (tenant)**. Inclui `portal_contato_id`, que filtra o SignalR, e `credencial_ref`, que aponta para o segredo onde está a senha (a senha não fica no banco) |
| | `acessos_corretor` | Quais usuários acessam quais corretores (N:N com papel) |
| Configurações | `configuracoes_corretor` | 1:1 com o corretor. Aceite e envio automáticos ficam **desligados** por padrão. Inclui limites, intervalos, canais de notificação e empreendimentos permitidos |
| Empreendimentos | `empreendimentos` | Catálogo global, com nome normalizado único e o GUID do portal |
| | `aliases_empreendimento` | Variações de nome. Cada variação normalizada aponta para **um** empreendimento |
| | `empreendimento_imagens` | Imagens no Cloudinary: `public_id` único, URL https, ordem, principal e se vai no WhatsApp |
| Books | `books_empreendimento` | Arquivo do book (SHA-256 único por empreendimento, para não reprocessar) e estado do processamento |
| | `infos_comerciais` | Informações extraídas: categoria, chave, valor, página, confiança e vigência |
| | `tipologias` | Quartos, suítes, metragem e vagas de cada planta |
| | `importacoes_books`, `itens_importacao_book` | Cada execução da importação e o resultado por arquivo |
| | `correspondencias_portal` | Nome vindo do portal × empreendimento cadastrado, com confirmação |
| Leads | `leads` | Oportunidade, identificada de forma **única por (corretor, MDVOP)** |
| | `historico_fases_lead` | Linha do tempo de fases e subfases |
| | `eventos_oportunidade` | Cada detecção (SignalR, DOM, grade), registrada antes mesmo de o MDVOP ser conhecido e deduplicada |
| | `interacoes_lead` | Notas, contatos e retornos registrados no painel |
| WhatsApp | `modelos_whatsapp` | Modelos (templates) por corretor, versionados |
| | `mensagens_whatsapp` | Mensagens enviadas e recebidas, com status, idempotência e ID do provedor |
| | `status_mensagem_historico` | Histórico de status (webhooks), deduplicado pelo ID do evento |
| | `consumo_whatsapp` | Consumo da API por corretor, dia, categoria e provedor: contadores e custo |
| | `conexoes_whatsapp` | 1:1 com o corretor. WhatsApp por QR Code: situação, número, início e motivo da queda, alerta enviado, modo (teste ou produção) e o último teste |
| | `sessao_whatsapp` | Chaves da sessão do WhatsApp, cada uma **cifrada** (AES-256-GCM). O nome da chave não revela telefones |
| Portal | `sessoes_portal` | Sessões autenticadas: metadados e estado **cifrado** opcional (AES-GCM, com a chave fora do banco) |
| Painel | `automacoes_corretor` | Liga/desliga e estado de cada automação por corretor |
| | `integracoes_corretor` | Portal, WhatsApp e Telegram: configuração e segredos **cifrados** (AES-256-GCM) |
| | `atividades` | Linha do tempo exibida no painel |
| Funcionamento | `agendamentos_funcionamento` | Janelas semanais |
| | `excecoes_agenda` | Folgas, feriados e horários extras |
| | `plantoes` | Plantões do aceite automático: início e fim |
| Robô | `estado_robo` | Estado atual por corretor: status, presença, SignalR, modo somente leitura, último heartbeat |
| | `heartbeats_robo` | Série temporal de monitoramento |
| Notificações | `notificacoes` | Por corretor e usuário, com canal, status e deduplicação |
| Filas | `tarefas_fila` | Fila de processamento com lease, tentativas, backoff e idempotência |
| Erros | `ocorrencias` | Erros e ocorrências. As repetições de um erro aberto são agregadas por *fingerprint* |
| Auditoria | `logs_auditoria` | Trilha **somente inclusão** |

## Isolamento entre corretores
1. Toda tabela de dados de corretor tem `corretor_id` (NOT NULL, com FK).
2. As tabelas filhas referenciam o pai pelo par **`(id, corretor_id)`** (FK composta). O banco **rejeita** uma mensagem, um evento ou um histórico do corretor B que aponte para um lead do corretor A. Isso foi testado.
3. As chaves únicas incluem o corretor: `(corretor_id, mdvop)`, `(corretor_id, chave_idempotencia)` etc. O mesmo MDVOP pode existir para dois corretores sem conflito.
4. As funções de [src/db/repositorio.ts](../backend/src/db/repositorio.ts) exigem `corretorId` e filtram por ele.
5. Próximo passo possível: Row-Level Security do PostgreSQL (`SET app.corretor_id` por transação), quando existir o frontend com vários usuários.

## Prevenção de duplicidades
| Caso | Mecanismo |
|---|---|
| Mesmo lead capturado de novo | `UNIQUE (corretor_id, mdvop)` e `salvarLead()` com `INSERT … ON CONFLICT`. Campos ausentes não apagam valores já gravados |
| Mesma oportunidade por SignalR e DOM | `UNIQUE (corretor_id, chave_deduplicacao)`, com a chave = hash do tipo e do GUID da oportunidade |
| Mensagem enviada duas vezes | `UNIQUE (corretor_id, chave_idempotencia)` e `UNIQUE provedor_mensagem_id`. A segunda mensagem fica no mesmo registro da primeira, com status próprio e `UNIQUE segunda_provedor_id` |
| Webhook repetido | `UNIQUE provedor_evento_id` |
| Tarefa enfileirada duas vezes | `UNIQUE chave_idempotencia` (o corretor entra na chave) |
| Dois trabalhadores na mesma tarefa | `SELECT … FOR UPDATE SKIP LOCKED` e lease (`bloqueada_ate`) |
| Duas sessões ativas | Coluna sentinela `ativa_corretor_id` UNIQUE, mantida por trigger |
| Erro repetido | Coluna sentinela `fingerprint_aberta` UNIQUE, com `quantidade + 1` |
| Notificação repetida | `UNIQUE (corretor_id, chave_deduplicacao)` |
| Book reprocessado | `UNIQUE (empreendimento_id, hash_arquivo)` |
| Variação de nome repetida | `UNIQUE alias_normalizado` e `UNIQUE nome_normalizado` |
| Colunas opcionais em chaves únicas | `NULLS NOT DISTINCT` (PostgreSQL 15+) em `infos_comerciais`, `historico_fases_lead` e `excecoes_agenda` |

## Regras no SQL da migração (fora do schema Prisma)
O SQL de [prisma/migrations/20261125000000_estrutura_inicial/migration.sql](../backend/prisma/migrations/20261125000000_estrutura_inicial/migration.sql) acrescenta ao que o Prisma gera:
- **22 CHECKs:**
  - Formato de MDVOP `^MDVOP-[0-9]{6,12}$` e de telefone E.164.
  - E-mail e nomes normalizados em minúsculas, slug, UF, hash SHA-256.
  - Dia da semana de 0 a 6, `hora_fim > hora_inicio`, confiança entre 0 e 1, contadores não negativos.
- **Triggers:**
  - As duas sentinelas descritas acima.
  - O bloqueio de `UPDATE`, `DELETE` e `TRUNCATE` em `logs_auditoria`.
- **`NULLS NOT DISTINCT`** nos três índices citados.

`npm run db:drift` confirmou que o Prisma não vê divergência entre o schema e o banco. Assim, migrações futuras não desfazem essas regras.

## Exclusões
O padrão é `RESTRICT`: não se apaga um corretor com leads, nem um empreendimento com books. `CASCADE` vale só para dependentes puros (aliases, histórico de status de mensagem, acessos, agenda, estado do robô). O caminho previsto para desativar é `status = INATIVO`, não `DELETE`.

## Migrações
| Migração | O que muda |
|---|---|
| `20261219200000_registro_portal` | Aceita a automação `registro_portal` em `automacoes_corretor`. Só amplia a regra: não altera nem apaga dados |
| `20261225120000_whatsapp_baileys` | Cria `conexoes_whatsapp` e `sessao_whatsapp`. O limite de primeiros contatos passa a 10 por dia, inclusive para quem ainda tinha o padrão antigo (200); limite escolhido à mão não muda |
| `20261229120000_segunda_mensagem` | Acrescenta a segunda mensagem do primeiro contato em `modelos_whatsapp` (texto) e em `mensagens_whatsapp` (texto, status, horário e erro). São colunas vazias: não altera dados, e a versão anterior do servidor continua funcionando |

As filas `extracao`, `whatsapp`, `whatsapp-segunda` e `registro` usam `tarefas_fila`, que já existia. As respostas dos clientes ficam em `mensagens_whatsapp` com direção `ENTRADA`.

## Como criar uma nova migração
O usuário do Render pode não ter permissão para criar *shadow database*, então o fluxo é:
```bash
# 1. edite prisma/schema.prisma
# 2. gere o SQL incremental a partir do estado atual do banco
npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script > prisma/migrations/<AAAAMMDDhhmmss>_<nome>/migration.sql
# 3. revise o SQL e aplique
npm run db:migrate
npm run db:drift     # deve sair com código 0 (sem divergência)
```

## Comandos
| Comando | O que faz |
|---|---|
| `npm run db:check` | Teste de conectividade (versão, latência, TLS, fuso, tabelas), sem mostrar credenciais |
| `npm run db:migrate` | Aplica as migrações pendentes (`prisma migrate deploy`) |
| `npm run db:status` | Status das migrações |
| `npm run db:drift` | Verifica divergência entre o schema e o banco |
| `npm run db:generate` | Gera o Prisma Client em `src/generated/prisma`, que o git ignora |
| `npm test` | Testes unitários e de integração em um PostgreSQL temporário, criado e apagado a cada execução |
