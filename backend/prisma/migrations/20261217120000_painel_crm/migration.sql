-- CreateEnum
CREATE TYPE "etapa_atendimento" AS ENUM ('NOVO', 'AGUARDANDO_CONTATO', 'CONTATADO', 'EM_ATENDIMENTO', 'VISITA_AGENDADA', 'EM_NEGOCIACAO', 'VENDA_REALIZADA', 'SEM_INTERESSE', 'PERDIDO');

-- AlterTable
ALTER TABLE "agendamentos_funcionamento" ALTER COLUMN "fuso_horario" SET DEFAULT 'America/Bahia';

-- AlterTable
ALTER TABLE "configuracoes_corretor" ADD COLUMN     "ferias_fim" DATE,
ADD COLUMN     "ferias_inicio" DATE,
ADD COLUMN     "funcionamento_24h" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "operacao_ativa" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "pausado_ate" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "corretores" ALTER COLUMN "fuso_horario" SET DEFAULT 'America/Bahia';

-- AlterTable
ALTER TABLE "estado_robo" ADD COLUMN     "instancia_id" VARCHAR(120),
ADD COLUMN     "lease_ate" TIMESTAMPTZ(3),
ADD COLUMN     "reinicios" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "cadastro_manual" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "etapa" "etapa_atendimento" NOT NULL DEFAULT 'NOVO',
ADD COLUMN     "observacoes" TEXT,
ADD COLUMN     "proximo_retorno_em" TIMESTAMPTZ(3),
ALTER COLUMN "mdvop" DROP NOT NULL;

-- AlterTable
ALTER TABLE "modelos_whatsapp" ADD COLUMN     "empreendimento_id" UUID,
ADD COLUMN     "escopo" VARCHAR(20) NOT NULL DEFAULT 'GENERICA',
ADD COLUMN     "nome_template_meta" VARCHAR(120);

-- AlterTable
ALTER TABLE "usuarios" ADD COLUMN     "telefone" VARCHAR(20),
ADD COLUMN     "token_versao" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "interacoes_lead" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "tipo" VARCHAR(20) NOT NULL,
    "descricao" TEXT NOT NULL,
    "usuario_id" UUID,
    "autor" VARCHAR(160),
    "ocorrido_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interacoes_lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automacoes_corretor" (
    "corretor_id" UUID NOT NULL,
    "chave" VARCHAR(40) NOT NULL,
    "habilitada" BOOLEAN NOT NULL DEFAULT false,
    "estado" VARCHAR(30) NOT NULL DEFAULT 'DESLIGADO',
    "detalhe" VARCHAR(300),
    "ultima_execucao_em" TIMESTAMPTZ(3),
    "ultimo_sucesso_em" TIMESTAMPTZ(3),
    "ultimo_erro_em" TIMESTAMPTZ(3),
    "ultimo_erro" VARCHAR(500),
    "alterado_por" VARCHAR(160),
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "automacoes_corretor_pkey" PRIMARY KEY ("corretor_id","chave")
);

-- CreateTable
CREATE TABLE "integracoes_corretor" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "tipo" VARCHAR(20) NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT false,
    "config" JSONB NOT NULL DEFAULT '{}',
    "segredos_cifrados" BYTEA,
    "cifra_iv" BYTEA,
    "cifra_tag" BYTEA,
    "conta" VARCHAR(200),
    "estado" VARCHAR(30) NOT NULL DEFAULT 'NAO_CONFIGURADO',
    "detalhe" VARCHAR(300),
    "ultima_verificacao_em" TIMESTAMPTZ(3),
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "integracoes_corretor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "atividades" (
    "id" UUID NOT NULL,
    "corretor_id" UUID,
    "lead_id" UUID,
    "tipo" VARCHAR(60) NOT NULL,
    "titulo" VARCHAR(200) NOT NULL,
    "descricao" TEXT,
    "gravidade" VARCHAR(10) NOT NULL DEFAULT 'INFO',
    "origem" VARCHAR(10) NOT NULL DEFAULT 'SISTEMA',
    "usuario_id" UUID,
    "usuario_nome" VARCHAR(160),
    "tecnico" BOOLEAN NOT NULL DEFAULT false,
    "ocorrido_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "atividades_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "interacoes_lead_lead_id_ocorrido_em_idx" ON "interacoes_lead"("lead_id", "ocorrido_em" DESC);

-- CreateIndex
CREATE INDEX "interacoes_lead_corretor_id_idx" ON "interacoes_lead"("corretor_id");

-- CreateIndex
CREATE UNIQUE INDEX "integracoes_corretor_corretor_id_tipo_key" ON "integracoes_corretor"("corretor_id", "tipo");

-- CreateIndex
CREATE INDEX "atividades_corretor_id_ocorrido_em_idx" ON "atividades"("corretor_id", "ocorrido_em" DESC);

-- CreateIndex
CREATE INDEX "atividades_ocorrido_em_idx" ON "atividades"("ocorrido_em" DESC);

-- CreateIndex
CREATE INDEX "leads_corretor_id_etapa_idx" ON "leads"("corretor_id", "etapa");

-- CreateIndex
CREATE INDEX "leads_corretor_id_proximo_retorno_em_idx" ON "leads"("corretor_id", "proximo_retorno_em");

-- AddForeignKey
ALTER TABLE "interacoes_lead" ADD CONSTRAINT "interacoes_lead_lead_id_corretor_id_fkey" FOREIGN KEY ("lead_id", "corretor_id") REFERENCES "leads"("id", "corretor_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modelos_whatsapp" ADD CONSTRAINT "modelos_whatsapp_empreendimento_id_fkey" FOREIGN KEY ("empreendimento_id") REFERENCES "empreendimentos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automacoes_corretor" ADD CONSTRAINT "automacoes_corretor_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "integracoes_corretor" ADD CONSTRAINT "integracoes_corretor_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "atividades" ADD CONSTRAINT "atividades_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ---------------------------------------------------------------------------- restrições adicionais
-- Lead sem MDVOP só é permitido em cadastro manual do CRM (o formato MDVOP continua validado por leads_mdvop_formato_ck).
ALTER TABLE "leads"
  ADD CONSTRAINT "leads_mdvop_ou_manual_ck" CHECK ("mdvop" IS NOT NULL OR "cadastro_manual");

ALTER TABLE "interacoes_lead"
  ADD CONSTRAINT "interacoes_lead_tipo_ck" CHECK ("tipo" IN ('SISTEMA', 'ETAPA', 'NOTA', 'RETORNO', 'CONTATO', 'MENSAGEM'));

ALTER TABLE "automacoes_corretor"
  ADD CONSTRAINT "automacoes_corretor_chave_ck" CHECK ("chave" IN ('monitoramento_portal', 'manter_online', 'aceite_automatico', 'captura_dados', 'armazenamento', 'identificacao_empreendimento', 'geracao_mensagens', 'envio_whatsapp', 'notificacoes_telegram', 'lembretes')),
  ADD CONSTRAINT "automacoes_corretor_estado_ck" CHECK ("estado" IN ('ATIVO', 'PAUSADO', 'INICIANDO', 'AGUARDANDO_CONFIGURACAO', 'RECONECTANDO', 'DESCONECTADO', 'ERRO', 'INDISPONIVEL', 'DESLIGADO'));

ALTER TABLE "integracoes_corretor"
  ADD CONSTRAINT "integracoes_corretor_tipo_ck" CHECK ("tipo" IN ('PORTAL', 'WHATSAPP', 'TELEGRAM')),
  ADD CONSTRAINT "integracoes_corretor_cifra_ck" CHECK (("segredos_cifrados" IS NULL) = ("cifra_iv" IS NULL) AND ("cifra_iv" IS NULL) = ("cifra_tag" IS NULL));

ALTER TABLE "atividades"
  ADD CONSTRAINT "atividades_gravidade_ck" CHECK ("gravidade" IN ('INFO', 'SUCESSO', 'AVISO', 'ERRO')),
  ADD CONSTRAINT "atividades_origem_ck" CHECK ("origem" IN ('ROBO', 'USUARIO', 'SISTEMA'));

ALTER TABLE "modelos_whatsapp"
  ADD CONSTRAINT "modelos_whatsapp_escopo_ck" CHECK ("escopo" IN ('PADRAO', 'GENERICA', 'EMPREENDIMENTO')),
  ADD CONSTRAINT "modelos_whatsapp_escopo_emp_ck" CHECK ("escopo" <> 'EMPREENDIMENTO' OR "empreendimento_id" IS NOT NULL);
