-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "papel_usuario" AS ENUM ('ADMIN', 'GESTOR', 'CORRETOR', 'OPERADOR');

-- CreateEnum
CREATE TYPE "status_corretor" AS ENUM ('ATIVO', 'PAUSADO', 'INATIVO');

-- CreateEnum
CREATE TYPE "origem_alias" AS ENUM ('PORTAL', 'SIGNALR', 'BOOK', 'MANUAL');

-- CreateEnum
CREATE TYPE "status_processamento" AS ENUM ('PENDENTE', 'PROCESSANDO', 'CONCLUIDO', 'FALHOU');

-- CreateEnum
CREATE TYPE "categoria_info_comercial" AS ENUM ('PRECO', 'CONDICAO_PAGAMENTO', 'TIPOLOGIA', 'METRAGEM', 'ENTREGA', 'LOCALIZACAO', 'LAZER', 'DIFERENCIAL', 'DOCUMENTACAO', 'OUTRO');

-- CreateEnum
CREATE TYPE "status_lead" AS ENUM ('DETECTADO', 'AGUARDANDO_ACEITE', 'ACEITO', 'EM_CONTATO', 'EM_ATENDIMENTO', 'DESCARTADO', 'PERDIDO', 'GANHO', 'EXPIRADO');

-- CreateEnum
CREATE TYPE "canal_deteccao" AS ENUM ('SIGNALR', 'DOM', 'GRADE', 'MANUAL');

-- CreateEnum
CREATE TYPE "categoria_modelo_whatsapp" AS ENUM ('MARKETING', 'UTILITY', 'AUTHENTICATION');

-- CreateEnum
CREATE TYPE "status_aprovacao_modelo" AS ENUM ('RASCUNHO', 'PENDENTE', 'APROVADO', 'REJEITADO', 'PAUSADO', 'DESATIVADO');

-- CreateEnum
CREATE TYPE "direcao_mensagem" AS ENUM ('SAIDA', 'ENTRADA');

-- CreateEnum
CREATE TYPE "status_mensagem" AS ENUM ('PENDENTE', 'ENFILEIRADA', 'ENVIADA', 'ENTREGUE', 'LIDA', 'RECEBIDA', 'FALHOU', 'CANCELADA');

-- CreateEnum
CREATE TYPE "status_sessao_portal" AS ENUM ('ATIVA', 'EXPIRADA', 'ENCERRADA', 'INVALIDA', 'AGUARDANDO_INTERVENCAO');

-- CreateEnum
CREATE TYPE "tipo_excecao_agenda" AS ENUM ('FOLGA', 'EXTRA');

-- CreateEnum
CREATE TYPE "status_robo" AS ENUM ('PARADO', 'INICIANDO', 'OBSERVANDO', 'OPERANDO', 'PAUSADO', 'AGUARDANDO_INTERVENCAO', 'ERRO');

-- CreateEnum
CREATE TYPE "presenca_portal" AS ENUM ('ONLINE', 'OFFLINE', 'DESCONHECIDA');

-- CreateEnum
CREATE TYPE "tipo_notificacao" AS ENUM ('NOVO_LEAD', 'LEAD_ACEITO', 'SESSAO_EXPIRADA', 'INTERVENCAO_NECESSARIA', 'ROBO_PARADO', 'ERRO', 'LIMITE_API', 'SISTEMA');

-- CreateEnum
CREATE TYPE "canal_notificacao" AS ENUM ('SISTEMA', 'WHATSAPP', 'TELEGRAM', 'EMAIL');

-- CreateEnum
CREATE TYPE "status_notificacao" AS ENUM ('PENDENTE', 'ENVIADA', 'LIDA', 'FALHOU', 'CANCELADA');

-- CreateEnum
CREATE TYPE "severidade" AS ENUM ('DEBUG', 'INFO', 'AVISO', 'ERRO', 'CRITICO');

-- CreateEnum
CREATE TYPE "status_tarefa" AS ENUM ('PENDENTE', 'EM_PROCESSAMENTO', 'CONCLUIDA', 'FALHOU', 'CANCELADA', 'MORTA');

-- CreateEnum
CREATE TYPE "categoria_ocorrencia" AS ENUM ('AUTENTICACAO', 'SESSAO', 'REDE', 'PORTAL', 'SIGNALR', 'WHATSAPP', 'BANCO', 'FILA', 'INTERNO');

-- CreateEnum
CREATE TYPE "tipo_ator" AS ENUM ('USUARIO', 'ROBO', 'SISTEMA');

-- CreateTable
CREATE TABLE "usuarios" (
    "id" UUID NOT NULL,
    "nome" VARCHAR(160) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "papel" "papel_usuario" NOT NULL DEFAULT 'CORRETOR',
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "senha_hash" VARCHAR(255),
    "ultimo_acesso_em" TIMESTAMPTZ(3),
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "usuarios_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "corretores" (
    "id" UUID NOT NULL,
    "nome" VARCHAR(160) NOT NULL,
    "slug" VARCHAR(60) NOT NULL,
    "status" "status_corretor" NOT NULL DEFAULT 'ATIVO',
    "portal_contato_id" UUID,
    "credencial_ref" VARCHAR(120),
    "telefone_whatsapp" VARCHAR(20),
    "fuso_horario" VARCHAR(64) NOT NULL DEFAULT 'America/Sao_Paulo',
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "corretores_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acessos_corretor" (
    "usuario_id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "papel" "papel_usuario" NOT NULL DEFAULT 'CORRETOR',
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "acessos_corretor_pkey" PRIMARY KEY ("usuario_id","corretor_id")
);

-- CreateTable
CREATE TABLE "configuracoes_corretor" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "aceite_automatico" BOOLEAN NOT NULL DEFAULT false,
    "envio_whatsapp_automatico" BOOLEAN NOT NULL DEFAULT false,
    "atraso_primeira_mensagem_seg" INTEGER NOT NULL DEFAULT 60,
    "intervalo_min_mensagens_seg" INTEGER NOT NULL DEFAULT 30,
    "limite_diario_mensagens" INTEGER NOT NULL DEFAULT 200,
    "modelo_mensagem_inicial_id" UUID,
    "canais_notificacao" "canal_notificacao"[] DEFAULT ARRAY['SISTEMA']::"canal_notificacao"[],
    "empreendimentos_permitidos_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "preferencias" JSONB NOT NULL DEFAULT '{}',
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "configuracoes_corretor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "empreendimentos" (
    "id" UUID NOT NULL,
    "nome" VARCHAR(160) NOT NULL,
    "nome_normalizado" VARCHAR(160) NOT NULL,
    "portal_empreendimento_id" UUID,
    "cidade" VARCHAR(100),
    "estado" CHAR(2),
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "empreendimentos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "aliases_empreendimento" (
    "id" UUID NOT NULL,
    "empreendimento_id" UUID NOT NULL,
    "alias" VARCHAR(200) NOT NULL,
    "alias_normalizado" VARCHAR(200) NOT NULL,
    "origem" "origem_alias" NOT NULL DEFAULT 'MANUAL',
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "aliases_empreendimento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "books_empreendimento" (
    "id" UUID NOT NULL,
    "empreendimento_id" UUID NOT NULL,
    "titulo" VARCHAR(200) NOT NULL,
    "hash_arquivo" CHAR(64) NOT NULL,
    "caminho_arquivo" VARCHAR(500),
    "origem_url" VARCHAR(1000),
    "tamanho_bytes" INTEGER,
    "data_referencia" DATE,
    "status_processamento" "status_processamento" NOT NULL DEFAULT 'PENDENTE',
    "processado_em" TIMESTAMPTZ(3),
    "erro_processamento" TEXT,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "books_empreendimento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "infos_comerciais" (
    "id" UUID NOT NULL,
    "empreendimento_id" UUID NOT NULL,
    "book_id" UUID,
    "categoria" "categoria_info_comercial" NOT NULL,
    "chave" VARCHAR(80) NOT NULL,
    "valor_texto" TEXT NOT NULL,
    "valor_numerico" DECIMAL(14,2),
    "unidade" VARCHAR(20),
    "pagina" INTEGER,
    "confianca" DECIMAL(3,2),
    "vigente_desde" DATE,
    "vigente_ate" DATE,
    "verificado" BOOLEAN NOT NULL DEFAULT false,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "infos_comerciais_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "mdvop" VARCHAR(20) NOT NULL,
    "portal_oportunidade_id" UUID,
    "portal_cliente_id" UUID,
    "nome" VARCHAR(200),
    "telefone" VARCHAR(20),
    "telefone_original" VARCHAR(40),
    "email" VARCHAR(254),
    "empreendimento_id" UUID,
    "empreendimento_texto" VARCHAR(200),
    "campanha" VARCHAR(200),
    "canal_origem" VARCHAR(120),
    "midia_origem" VARCHAR(120),
    "fase" VARCHAR(60),
    "subfase" VARCHAR(120),
    "temperatura" VARCHAR(20),
    "status" "status_lead" NOT NULL DEFAULT 'DETECTADO',
    "detectado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "aceito_em" TIMESTAMPTZ(3),
    "primeiro_contato_em" TIMESTAMPTZ(3),
    "expira_em" TIMESTAMPTZ(3),
    "sincronizado_portal_em" TIMESTAMPTZ(3),
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "historico_fases_lead" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "fase" VARCHAR(60) NOT NULL,
    "subfase" VARCHAR(120),
    "entrada_em" TIMESTAMPTZ(3) NOT NULL,
    "saida_em" TIMESTAMPTZ(3),
    "origem" VARCHAR(20) NOT NULL DEFAULT 'PORTAL',
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "historico_fases_lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eventos_oportunidade" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "lead_id" UUID,
    "portal_oportunidade_id" UUID,
    "tipo" VARCHAR(40) NOT NULL,
    "canal" "canal_deteccao" NOT NULL,
    "chave_deduplicacao" VARCHAR(128) NOT NULL,
    "resumo" JSONB NOT NULL DEFAULT '{}',
    "recebido_em" TIMESTAMPTZ(3) NOT NULL,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "eventos_oportunidade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modelos_whatsapp" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "nome" VARCHAR(120) NOT NULL,
    "idioma" VARCHAR(10) NOT NULL DEFAULT 'pt_BR',
    "versao" INTEGER NOT NULL DEFAULT 1,
    "categoria" "categoria_modelo_whatsapp" NOT NULL DEFAULT 'UTILITY',
    "corpo" TEXT NOT NULL,
    "variaveis" JSONB NOT NULL DEFAULT '[]',
    "provedor_modelo_id" VARCHAR(120),
    "status_aprovacao" "status_aprovacao_modelo" NOT NULL DEFAULT 'RASCUNHO',
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "modelos_whatsapp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mensagens_whatsapp" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "lead_id" UUID,
    "modelo_id" UUID,
    "direcao" "direcao_mensagem" NOT NULL,
    "telefone" VARCHAR(20) NOT NULL,
    "conteudo" TEXT NOT NULL,
    "provedor" VARCHAR(30) NOT NULL DEFAULT 'meta',
    "provedor_mensagem_id" VARCHAR(160),
    "chave_idempotencia" VARCHAR(160),
    "status" "status_mensagem" NOT NULL DEFAULT 'PENDENTE',
    "erro_codigo" VARCHAR(40),
    "erro_mensagem" TEXT,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "agendada_para" TIMESTAMPTZ(3),
    "enviada_em" TIMESTAMPTZ(3),
    "entregue_em" TIMESTAMPTZ(3),
    "lida_em" TIMESTAMPTZ(3),
    "recebida_em" TIMESTAMPTZ(3),
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mensagens_whatsapp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "status_mensagem_historico" (
    "id" UUID NOT NULL,
    "mensagem_id" UUID NOT NULL,
    "status" "status_mensagem" NOT NULL,
    "provedor_evento_id" VARCHAR(160),
    "detalhe" JSONB NOT NULL DEFAULT '{}',
    "ocorrido_em" TIMESTAMPTZ(3) NOT NULL,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "status_mensagem_historico_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consumo_whatsapp" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "provedor" VARCHAR(30) NOT NULL DEFAULT 'meta',
    "dia" DATE NOT NULL,
    "categoria" VARCHAR(30) NOT NULL DEFAULT 'TOTAL',
    "mensagens_enviadas" INTEGER NOT NULL DEFAULT 0,
    "mensagens_entregues" INTEGER NOT NULL DEFAULT 0,
    "mensagens_lidas" INTEGER NOT NULL DEFAULT 0,
    "mensagens_falhas" INTEGER NOT NULL DEFAULT 0,
    "mensagens_recebidas" INTEGER NOT NULL DEFAULT 0,
    "conversas_iniciadas" INTEGER NOT NULL DEFAULT 0,
    "chamadas_api" INTEGER NOT NULL DEFAULT 0,
    "custo_estimado" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "moeda" CHAR(3) NOT NULL DEFAULT 'BRL',
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "consumo_whatsapp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sessoes_portal" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "status" "status_sessao_portal" NOT NULL DEFAULT 'ATIVA',
    "ativa_corretor_id" UUID,
    "perfil_navegador" VARCHAR(200),
    "maquina" VARCHAR(120),
    "estado_cifrado" BYTEA,
    "cifra_iv" BYTEA,
    "cifra_tag" BYTEA,
    "autenticada_em" TIMESTAMPTZ(3) NOT NULL,
    "ultima_verificacao_em" TIMESTAMPTZ(3),
    "expira_em" TIMESTAMPTZ(3),
    "encerrada_em" TIMESTAMPTZ(3),
    "motivo_encerramento" VARCHAR(200),
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sessoes_portal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agendamentos_funcionamento" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "dia_semana" SMALLINT NOT NULL,
    "hora_inicio" TIME(0) NOT NULL,
    "hora_fim" TIME(0) NOT NULL,
    "fuso_horario" VARCHAR(64) NOT NULL DEFAULT 'America/Sao_Paulo',
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "agendamentos_funcionamento_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "excecoes_agenda" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "data" DATE NOT NULL,
    "tipo" "tipo_excecao_agenda" NOT NULL,
    "hora_inicio" TIME(0),
    "hora_fim" TIME(0),
    "motivo" VARCHAR(200),
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "excecoes_agenda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "estado_robo" (
    "corretor_id" UUID NOT NULL,
    "status" "status_robo" NOT NULL DEFAULT 'PARADO',
    "presenca_portal" "presenca_portal" NOT NULL DEFAULT 'DESCONHECIDA',
    "signalr_estado" VARCHAR(30),
    "modo_somente_leitura" BOOLEAN NOT NULL DEFAULT true,
    "versao_app" VARCHAR(40),
    "maquina" VARCHAR(120),
    "pid" INTEGER,
    "iniciado_em" TIMESTAMPTZ(3),
    "ultimo_heartbeat_em" TIMESTAMPTZ(3),
    "ultimo_lead_em" TIMESTAMPTZ(3),
    "ultimo_erro_em" TIMESTAMPTZ(3),
    "ultimo_erro_resumo" VARCHAR(500),
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "estado_robo_pkey" PRIMARY KEY ("corretor_id")
);

-- CreateTable
CREATE TABLE "heartbeats_robo" (
    "id" BIGSERIAL NOT NULL,
    "corretor_id" UUID NOT NULL,
    "registrado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "status_robo" NOT NULL,
    "presenca_portal" "presenca_portal" NOT NULL DEFAULT 'DESCONHECIDA',
    "signalr_estado" VARCHAR(30),
    "memoria_mb" INTEGER,
    "metricas" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "heartbeats_robo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notificacoes" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "usuario_id" UUID,
    "tipo" "tipo_notificacao" NOT NULL,
    "canal" "canal_notificacao" NOT NULL DEFAULT 'SISTEMA',
    "severidade" "severidade" NOT NULL DEFAULT 'INFO',
    "titulo" VARCHAR(200) NOT NULL,
    "mensagem" TEXT NOT NULL,
    "referencia_tipo" VARCHAR(40),
    "referencia_id" UUID,
    "status" "status_notificacao" NOT NULL DEFAULT 'PENDENTE',
    "chave_deduplicacao" VARCHAR(160),
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "erro" TEXT,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enviada_em" TIMESTAMPTZ(3),
    "lida_em" TIMESTAMPTZ(3),

    CONSTRAINT "notificacoes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tarefas_fila" (
    "id" UUID NOT NULL,
    "corretor_id" UUID,
    "fila" VARCHAR(40) NOT NULL DEFAULT 'padrao',
    "tipo" VARCHAR(60) NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "status_tarefa" NOT NULL DEFAULT 'PENDENTE',
    "prioridade" INTEGER NOT NULL DEFAULT 0,
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "max_tentativas" INTEGER NOT NULL DEFAULT 5,
    "disponivel_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "bloqueada_por" VARCHAR(120),
    "bloqueada_ate" TIMESTAMPTZ(3),
    "chave_idempotencia" VARCHAR(200),
    "resultado" JSONB,
    "ultimo_erro" TEXT,
    "iniciada_em" TIMESTAMPTZ(3),
    "concluida_em" TIMESTAMPTZ(3),
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tarefas_fila_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ocorrencias" (
    "id" UUID NOT NULL,
    "corretor_id" UUID,
    "severidade" "severidade" NOT NULL,
    "categoria" "categoria_ocorrencia" NOT NULL,
    "codigo" VARCHAR(80),
    "mensagem" TEXT NOT NULL,
    "detalhes" JSONB NOT NULL DEFAULT '{}',
    "fingerprint" VARCHAR(64) NOT NULL,
    "fingerprint_aberta" VARCHAR(200),
    "quantidade" INTEGER NOT NULL DEFAULT 1,
    "primeira_ocorrencia_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultima_ocorrencia_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvida_em" TIMESTAMPTZ(3),
    "resolucao" TEXT,

    CONSTRAINT "ocorrencias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "logs_auditoria" (
    "id" BIGSERIAL NOT NULL,
    "ocorrido_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ator" "tipo_ator" NOT NULL,
    "usuario_id" UUID,
    "corretor_id" UUID,
    "acao" VARCHAR(80) NOT NULL,
    "entidade" VARCHAR(60) NOT NULL,
    "entidade_id" VARCHAR(80),
    "antes" JSONB,
    "depois" JSONB,
    "origem" VARCHAR(60),
    "ip" VARCHAR(45),

    CONSTRAINT "logs_auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "usuarios_email_key" ON "usuarios"("email");

-- CreateIndex
CREATE UNIQUE INDEX "corretores_slug_key" ON "corretores"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "corretores_portal_contato_id_key" ON "corretores"("portal_contato_id");

-- CreateIndex
CREATE INDEX "acessos_corretor_corretor_id_idx" ON "acessos_corretor"("corretor_id");

-- CreateIndex
CREATE UNIQUE INDEX "configuracoes_corretor_corretor_id_key" ON "configuracoes_corretor"("corretor_id");

-- CreateIndex
CREATE UNIQUE INDEX "empreendimentos_nome_normalizado_key" ON "empreendimentos"("nome_normalizado");

-- CreateIndex
CREATE UNIQUE INDEX "empreendimentos_portal_empreendimento_id_key" ON "empreendimentos"("portal_empreendimento_id");

-- CreateIndex
CREATE INDEX "empreendimentos_ativo_nome_idx" ON "empreendimentos"("ativo", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "aliases_empreendimento_alias_normalizado_key" ON "aliases_empreendimento"("alias_normalizado");

-- CreateIndex
CREATE INDEX "aliases_empreendimento_empreendimento_id_idx" ON "aliases_empreendimento"("empreendimento_id");

-- CreateIndex
CREATE INDEX "books_empreendimento_status_processamento_idx" ON "books_empreendimento"("status_processamento");

-- CreateIndex
CREATE UNIQUE INDEX "books_empreendimento_empreendimento_id_hash_arquivo_key" ON "books_empreendimento"("empreendimento_id", "hash_arquivo");

-- CreateIndex
CREATE INDEX "infos_comerciais_book_id_idx" ON "infos_comerciais"("book_id");

-- CreateIndex
CREATE UNIQUE INDEX "infos_comerciais_empreendimento_id_categoria_chave_book_id_key" ON "infos_comerciais"("empreendimento_id", "categoria", "chave", "book_id") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "leads_corretor_id_status_detectado_em_idx" ON "leads"("corretor_id", "status", "detectado_em" DESC);

-- CreateIndex
CREATE INDEX "leads_corretor_id_telefone_idx" ON "leads"("corretor_id", "telefone");

-- CreateIndex
CREATE INDEX "leads_empreendimento_id_idx" ON "leads"("empreendimento_id");

-- CreateIndex
CREATE UNIQUE INDEX "leads_corretor_id_mdvop_key" ON "leads"("corretor_id", "mdvop");

-- CreateIndex
CREATE UNIQUE INDEX "leads_corretor_id_portal_oportunidade_id_key" ON "leads"("corretor_id", "portal_oportunidade_id");

-- CreateIndex
CREATE UNIQUE INDEX "leads_id_corretor_id_key" ON "leads"("id", "corretor_id");

-- CreateIndex
CREATE INDEX "historico_fases_lead_corretor_id_idx" ON "historico_fases_lead"("corretor_id");

-- CreateIndex
CREATE UNIQUE INDEX "historico_fases_lead_lead_id_fase_subfase_entrada_em_key" ON "historico_fases_lead"("lead_id", "fase", "subfase", "entrada_em") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "eventos_oportunidade_corretor_id_portal_oportunidade_id_idx" ON "eventos_oportunidade"("corretor_id", "portal_oportunidade_id");

-- CreateIndex
CREATE INDEX "eventos_oportunidade_corretor_id_recebido_em_idx" ON "eventos_oportunidade"("corretor_id", "recebido_em" DESC);

-- CreateIndex
CREATE INDEX "eventos_oportunidade_lead_id_idx" ON "eventos_oportunidade"("lead_id");

-- CreateIndex
CREATE UNIQUE INDEX "eventos_oportunidade_corretor_id_chave_deduplicacao_key" ON "eventos_oportunidade"("corretor_id", "chave_deduplicacao");

-- CreateIndex
CREATE UNIQUE INDEX "modelos_whatsapp_corretor_id_nome_idioma_versao_key" ON "modelos_whatsapp"("corretor_id", "nome", "idioma", "versao");

-- CreateIndex
CREATE UNIQUE INDEX "modelos_whatsapp_id_corretor_id_key" ON "modelos_whatsapp"("id", "corretor_id");

-- CreateIndex
CREATE UNIQUE INDEX "mensagens_whatsapp_provedor_mensagem_id_key" ON "mensagens_whatsapp"("provedor_mensagem_id");

-- CreateIndex
CREATE INDEX "mensagens_whatsapp_corretor_id_status_agendada_para_idx" ON "mensagens_whatsapp"("corretor_id", "status", "agendada_para");

-- CreateIndex
CREATE INDEX "mensagens_whatsapp_corretor_id_lead_id_criado_em_idx" ON "mensagens_whatsapp"("corretor_id", "lead_id", "criado_em" DESC);

-- CreateIndex
CREATE INDEX "mensagens_whatsapp_corretor_id_telefone_idx" ON "mensagens_whatsapp"("corretor_id", "telefone");

-- CreateIndex
CREATE UNIQUE INDEX "mensagens_whatsapp_corretor_id_chave_idempotencia_key" ON "mensagens_whatsapp"("corretor_id", "chave_idempotencia");

-- CreateIndex
CREATE UNIQUE INDEX "status_mensagem_historico_provedor_evento_id_key" ON "status_mensagem_historico"("provedor_evento_id");

-- CreateIndex
CREATE INDEX "status_mensagem_historico_mensagem_id_ocorrido_em_idx" ON "status_mensagem_historico"("mensagem_id", "ocorrido_em");

-- CreateIndex
CREATE UNIQUE INDEX "consumo_whatsapp_corretor_id_provedor_dia_categoria_key" ON "consumo_whatsapp"("corretor_id", "provedor", "dia", "categoria");

-- CreateIndex
CREATE UNIQUE INDEX "sessoes_portal_ativa_corretor_id_key" ON "sessoes_portal"("ativa_corretor_id");

-- CreateIndex
CREATE INDEX "sessoes_portal_corretor_id_autenticada_em_idx" ON "sessoes_portal"("corretor_id", "autenticada_em" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "agendamentos_funcionamento_corretor_id_dia_semana_hora_inic_key" ON "agendamentos_funcionamento"("corretor_id", "dia_semana", "hora_inicio");

-- CreateIndex
CREATE UNIQUE INDEX "excecoes_agenda_corretor_id_data_tipo_hora_inicio_key" ON "excecoes_agenda"("corretor_id", "data", "tipo", "hora_inicio") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "heartbeats_robo_corretor_id_registrado_em_idx" ON "heartbeats_robo"("corretor_id", "registrado_em" DESC);

-- CreateIndex
CREATE INDEX "notificacoes_corretor_id_status_criado_em_idx" ON "notificacoes"("corretor_id", "status", "criado_em" DESC);

-- CreateIndex
CREATE INDEX "notificacoes_usuario_id_lida_em_idx" ON "notificacoes"("usuario_id", "lida_em");

-- CreateIndex
CREATE UNIQUE INDEX "notificacoes_corretor_id_chave_deduplicacao_key" ON "notificacoes"("corretor_id", "chave_deduplicacao");

-- CreateIndex
CREATE UNIQUE INDEX "tarefas_fila_chave_idempotencia_key" ON "tarefas_fila"("chave_idempotencia");

-- CreateIndex
CREATE INDEX "tarefas_fila_fila_status_disponivel_em_prioridade_idx" ON "tarefas_fila"("fila", "status", "disponivel_em", "prioridade" DESC);

-- CreateIndex
CREATE INDEX "tarefas_fila_corretor_id_status_idx" ON "tarefas_fila"("corretor_id", "status");

-- CreateIndex
CREATE INDEX "tarefas_fila_status_bloqueada_ate_idx" ON "tarefas_fila"("status", "bloqueada_ate");

-- CreateIndex
CREATE UNIQUE INDEX "ocorrencias_fingerprint_aberta_key" ON "ocorrencias"("fingerprint_aberta");

-- CreateIndex
CREATE INDEX "ocorrencias_corretor_id_severidade_ultima_ocorrencia_em_idx" ON "ocorrencias"("corretor_id", "severidade", "ultima_ocorrencia_em" DESC);

-- CreateIndex
CREATE INDEX "ocorrencias_categoria_ultima_ocorrencia_em_idx" ON "ocorrencias"("categoria", "ultima_ocorrencia_em" DESC);

-- CreateIndex
CREATE INDEX "ocorrencias_fingerprint_idx" ON "ocorrencias"("fingerprint");

-- CreateIndex
CREATE INDEX "logs_auditoria_corretor_id_ocorrido_em_idx" ON "logs_auditoria"("corretor_id", "ocorrido_em" DESC);

-- CreateIndex
CREATE INDEX "logs_auditoria_entidade_entidade_id_idx" ON "logs_auditoria"("entidade", "entidade_id");

-- CreateIndex
CREATE INDEX "logs_auditoria_usuario_id_ocorrido_em_idx" ON "logs_auditoria"("usuario_id", "ocorrido_em" DESC);

-- AddForeignKey
ALTER TABLE "acessos_corretor" ADD CONSTRAINT "acessos_corretor_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "acessos_corretor" ADD CONSTRAINT "acessos_corretor_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "configuracoes_corretor" ADD CONSTRAINT "configuracoes_corretor_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "configuracoes_corretor" ADD CONSTRAINT "configuracoes_corretor_modelo_mensagem_inicial_id_corretor_fkey" FOREIGN KEY ("modelo_mensagem_inicial_id", "corretor_id") REFERENCES "modelos_whatsapp"("id", "corretor_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "aliases_empreendimento" ADD CONSTRAINT "aliases_empreendimento_empreendimento_id_fkey" FOREIGN KEY ("empreendimento_id") REFERENCES "empreendimentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "books_empreendimento" ADD CONSTRAINT "books_empreendimento_empreendimento_id_fkey" FOREIGN KEY ("empreendimento_id") REFERENCES "empreendimentos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "infos_comerciais" ADD CONSTRAINT "infos_comerciais_empreendimento_id_fkey" FOREIGN KEY ("empreendimento_id") REFERENCES "empreendimentos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "infos_comerciais" ADD CONSTRAINT "infos_comerciais_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books_empreendimento"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_empreendimento_id_fkey" FOREIGN KEY ("empreendimento_id") REFERENCES "empreendimentos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "historico_fases_lead" ADD CONSTRAINT "historico_fases_lead_lead_id_corretor_id_fkey" FOREIGN KEY ("lead_id", "corretor_id") REFERENCES "leads"("id", "corretor_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eventos_oportunidade" ADD CONSTRAINT "eventos_oportunidade_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eventos_oportunidade" ADD CONSTRAINT "eventos_oportunidade_lead_id_corretor_id_fkey" FOREIGN KEY ("lead_id", "corretor_id") REFERENCES "leads"("id", "corretor_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "modelos_whatsapp" ADD CONSTRAINT "modelos_whatsapp_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensagens_whatsapp" ADD CONSTRAINT "mensagens_whatsapp_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensagens_whatsapp" ADD CONSTRAINT "mensagens_whatsapp_lead_id_corretor_id_fkey" FOREIGN KEY ("lead_id", "corretor_id") REFERENCES "leads"("id", "corretor_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "mensagens_whatsapp" ADD CONSTRAINT "mensagens_whatsapp_modelo_id_corretor_id_fkey" FOREIGN KEY ("modelo_id", "corretor_id") REFERENCES "modelos_whatsapp"("id", "corretor_id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "status_mensagem_historico" ADD CONSTRAINT "status_mensagem_historico_mensagem_id_fkey" FOREIGN KEY ("mensagem_id") REFERENCES "mensagens_whatsapp"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consumo_whatsapp" ADD CONSTRAINT "consumo_whatsapp_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessoes_portal" ADD CONSTRAINT "sessoes_portal_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agendamentos_funcionamento" ADD CONSTRAINT "agendamentos_funcionamento_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "excecoes_agenda" ADD CONSTRAINT "excecoes_agenda_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "estado_robo" ADD CONSTRAINT "estado_robo_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "heartbeats_robo" ADD CONSTRAINT "heartbeats_robo_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notificacoes" ADD CONSTRAINT "notificacoes_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tarefas_fila" ADD CONSTRAINT "tarefas_fila_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ocorrencias" ADD CONSTRAINT "ocorrencias_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "logs_auditoria" ADD CONSTRAINT "logs_auditoria_usuario_id_fkey" FOREIGN KEY ("usuario_id") REFERENCES "usuarios"("id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "logs_auditoria" ADD CONSTRAINT "logs_auditoria_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE NO ACTION ON UPDATE CASCADE;


-- =============================================================================
-- Regras adicionais (não expressáveis no schema Prisma). Mantidas manualmente.
-- =============================================================================

-- Formatos e faixas --------------------------------------------------------------
ALTER TABLE "leads"
  ADD CONSTRAINT "leads_mdvop_formato_ck" CHECK ("mdvop" ~ '^MDVOP-[0-9]{6,12}$'),
  ADD CONSTRAINT "leads_telefone_e164_ck" CHECK ("telefone" IS NULL OR "telefone" ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT "leads_email_minusculo_ck" CHECK ("email" IS NULL OR "email" = lower(btrim("email")));

ALTER TABLE "mensagens_whatsapp"
  ADD CONSTRAINT "mensagens_whatsapp_telefone_e164_ck" CHECK ("telefone" ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT "mensagens_whatsapp_tentativas_ck" CHECK ("tentativas" >= 0);

ALTER TABLE "usuarios"
  ADD CONSTRAINT "usuarios_email_normalizado_ck" CHECK ("email" = lower(btrim("email")) AND position('@' in "email") > 1);

ALTER TABLE "corretores"
  ADD CONSTRAINT "corretores_slug_ck" CHECK ("slug" ~ '^[a-z0-9][a-z0-9-]{1,59}$'),
  ADD CONSTRAINT "corretores_telefone_e164_ck" CHECK ("telefone_whatsapp" IS NULL OR "telefone_whatsapp" ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT "corretores_fuso_ck" CHECK (length("fuso_horario") > 0);

ALTER TABLE "empreendimentos"
  ADD CONSTRAINT "empreendimentos_estado_ck" CHECK ("estado" IS NULL OR "estado" ~ '^[A-Z]{2}$'),
  ADD CONSTRAINT "empreendimentos_nome_normalizado_ck" CHECK ("nome_normalizado" = lower("nome_normalizado") AND length("nome_normalizado") > 0);

ALTER TABLE "aliases_empreendimento"
  ADD CONSTRAINT "aliases_empreendimento_normalizado_ck" CHECK ("alias_normalizado" = lower("alias_normalizado") AND length("alias_normalizado") > 0);

ALTER TABLE "books_empreendimento"
  ADD CONSTRAINT "books_empreendimento_hash_ck" CHECK ("hash_arquivo" ~ '^[0-9a-f]{64}$');

ALTER TABLE "infos_comerciais"
  ADD CONSTRAINT "infos_comerciais_confianca_ck" CHECK ("confianca" IS NULL OR ("confianca" >= 0 AND "confianca" <= 1)),
  ADD CONSTRAINT "infos_comerciais_vigencia_ck" CHECK ("vigente_ate" IS NULL OR "vigente_desde" IS NULL OR "vigente_ate" >= "vigente_desde");

ALTER TABLE "configuracoes_corretor"
  ADD CONSTRAINT "configuracoes_corretor_limites_ck" CHECK (
    "atraso_primeira_mensagem_seg" >= 0 AND "intervalo_min_mensagens_seg" >= 0 AND "limite_diario_mensagens" >= 0);

ALTER TABLE "agendamentos_funcionamento"
  ADD CONSTRAINT "agendamentos_dia_semana_ck" CHECK ("dia_semana" BETWEEN 0 AND 6),
  ADD CONSTRAINT "agendamentos_intervalo_ck" CHECK ("hora_fim" > "hora_inicio");

ALTER TABLE "excecoes_agenda"
  ADD CONSTRAINT "excecoes_agenda_intervalo_ck" CHECK (
    ("hora_inicio" IS NULL AND "hora_fim" IS NULL) OR
    ("hora_inicio" IS NOT NULL AND "hora_fim" IS NOT NULL AND "hora_fim" > "hora_inicio"));

ALTER TABLE "tarefas_fila"
  ADD CONSTRAINT "tarefas_fila_tentativas_ck" CHECK ("tentativas" >= 0 AND "max_tentativas" >= 1);

ALTER TABLE "consumo_whatsapp"
  ADD CONSTRAINT "consumo_whatsapp_contadores_ck" CHECK (
    "mensagens_enviadas" >= 0 AND "mensagens_entregues" >= 0 AND "mensagens_lidas" >= 0 AND
    "mensagens_falhas" >= 0 AND "mensagens_recebidas" >= 0 AND "conversas_iniciadas" >= 0 AND
    "chamadas_api" >= 0 AND "custo_estimado" >= 0);

ALTER TABLE "ocorrencias"
  ADD CONSTRAINT "ocorrencias_quantidade_ck" CHECK ("quantidade" >= 1);

-- Uma sessão ATIVA por corretor: coluna sentinela mantida pelo banco ---------------
CREATE OR REPLACE FUNCTION "sessoes_portal_sentinela"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."ativa_corretor_id" := CASE WHEN NEW."status" = 'ATIVA' THEN NEW."corretor_id" ELSE NULL END;
  RETURN NEW;
END $$;

CREATE TRIGGER "sessoes_portal_sentinela_trg"
  BEFORE INSERT OR UPDATE ON "sessoes_portal"
  FOR EACH ROW EXECUTE FUNCTION "sessoes_portal_sentinela"();

-- Uma ocorrência ABERTA por (corretor, fingerprint): repetições viram quantidade+1 ---
CREATE OR REPLACE FUNCTION "ocorrencias_sentinela"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."fingerprint_aberta" := CASE
    WHEN NEW."resolvida_em" IS NULL THEN coalesce(NEW."corretor_id"::text, 'global') || ':' || NEW."fingerprint"
    ELSE NULL END;
  RETURN NEW;
END $$;

CREATE TRIGGER "ocorrencias_sentinela_trg"
  BEFORE INSERT OR UPDATE ON "ocorrencias"
  FOR EACH ROW EXECUTE FUNCTION "ocorrencias_sentinela"();

-- Auditoria somente inclusão ------------------------------------------------------
CREATE OR REPLACE FUNCTION "logs_auditoria_imutavel"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'logs_auditoria é somente inclusão (operação % bloqueada)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER "logs_auditoria_sem_alteracao_trg"
  BEFORE UPDATE OR DELETE ON "logs_auditoria"
  FOR EACH ROW EXECUTE FUNCTION "logs_auditoria_imutavel"();

CREATE TRIGGER "logs_auditoria_sem_truncate_trg"
  BEFORE TRUNCATE ON "logs_auditoria"
  FOR EACH STATEMENT EXECUTE FUNCTION "logs_auditoria_imutavel"();
