-- Aceite automático por modo (24h / desativado / plantões), plantões da corretora, materiais comerciais
-- dos empreendimentos (link do site, descrição para WhatsApp, imagens no Cloudinary) e versões de modelos.
-- Somente acréscimos: nenhuma tabela, coluna ou dado existente é removido.

-- CreateEnum
CREATE TYPE "modo_aceite" AS ENUM ('ATIVADO_24H', 'DESATIVADO', 'PLANTOES');

-- AlterTable
ALTER TABLE "configuracoes_corretor" ADD COLUMN     "modo_aceite" "modo_aceite" NOT NULL DEFAULT 'ATIVADO_24H';

-- AlterTable
ALTER TABLE "empreendimentos" ADD COLUMN     "descricao_whatsapp" TEXT,
ADD COLUMN     "link_site" VARCHAR(500);

-- AlterTable
ALTER TABLE "mensagens_whatsapp" ADD COLUMN     "midias" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "modelos_whatsapp" ADD COLUMN     "com_imagens" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "corpo_em_edicao" TEXT,
ADD COLUMN     "edicao_atualizada_em" TIMESTAMPTZ(3),
ADD COLUMN     "excluido_em" TIMESTAMPTZ(3),
ADD COLUMN     "nome_template_edicao" VARCHAR(120),
ADD COLUMN     "status_edicao" "status_aprovacao_modelo";

-- CreateTable
CREATE TABLE "plantoes" (
    "id" UUID NOT NULL,
    "corretor_id" UUID NOT NULL,
    "inicio" TIMESTAMPTZ(3) NOT NULL,
    "fim" TIMESTAMPTZ(3) NOT NULL,
    "observacao" VARCHAR(200),
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "plantoes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "empreendimento_imagens" (
    "id" UUID NOT NULL,
    "empreendimento_id" UUID NOT NULL,
    "url" VARCHAR(1000) NOT NULL,
    "cloudinary_public_id" VARCHAR(300),
    "ordem" INTEGER NOT NULL DEFAULT 0,
    "principal" BOOLEAN NOT NULL DEFAULT false,
    "enviar_whatsapp" BOOLEAN NOT NULL DEFAULT true,
    "largura" INTEGER,
    "altura" INTEGER,
    "formato" VARCHAR(20),
    "bytes" INTEGER,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "empreendimento_imagens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "plantoes_corretor_id_fim_idx" ON "plantoes"("corretor_id", "fim");

-- CreateIndex
CREATE UNIQUE INDEX "empreendimento_imagens_cloudinary_public_id_key" ON "empreendimento_imagens"("cloudinary_public_id");

-- CreateIndex
CREATE INDEX "empreendimento_imagens_empreendimento_id_ordem_idx" ON "empreendimento_imagens"("empreendimento_id", "ordem");

-- AddForeignKey
ALTER TABLE "plantoes" ADD CONSTRAINT "plantoes_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "empreendimento_imagens" ADD CONSTRAINT "empreendimento_imagens_empreendimento_id_fkey" FOREIGN KEY ("empreendimento_id") REFERENCES "empreendimentos"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Plantão sempre termina depois de começar (atravessar a meia-noite é permitido: são instantes absolutos).
ALTER TABLE "plantoes" ADD CONSTRAINT "plantoes_periodo_ck" CHECK ("fim" > "inicio");

-- Mantém o que já acontece hoje: quem está com o aceite automático desligado começa em "Desativado".
UPDATE "configuracoes_corretor" c SET "modo_aceite" = 'DESATIVADO'
WHERE NOT EXISTS (
  SELECT 1 FROM "automacoes_corretor" a
  WHERE a."corretor_id" = c."corretor_id" AND a."chave" = 'aceite_automatico' AND a."habilitada" = true
);

-- Novo uso de modelo: RESERVA (com empreendimento, sem depender de link/imagens). Só amplia a lista aceita.
ALTER TABLE "modelos_whatsapp" DROP CONSTRAINT "modelos_whatsapp_escopo_ck";
ALTER TABLE "modelos_whatsapp"
  ADD CONSTRAINT "modelos_whatsapp_escopo_ck" CHECK ("escopo" IN ('PADRAO', 'RESERVA', 'GENERICA', 'EMPREENDIMENTO'));

-- Materiais: links e imagens sempre por https (a Meta só baixa imagens por https).
ALTER TABLE "empreendimentos" ADD CONSTRAINT "empreendimentos_link_site_ck" CHECK ("link_site" IS NULL OR "link_site" ~* '^https://[^[:space:]]+$');
ALTER TABLE "empreendimento_imagens" ADD CONSTRAINT "empreendimento_imagens_url_ck" CHECK ("url" ~* '^https://[^[:space:]]+$');
ALTER TABLE "empreendimento_imagens" ADD CONSTRAINT "empreendimento_imagens_ordem_ck" CHECK ("ordem" >= 0);
