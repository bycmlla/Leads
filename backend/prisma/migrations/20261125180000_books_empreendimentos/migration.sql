-- CreateEnum
CREATE TYPE "status_revisao" AS ENUM ('PENDENTE', 'APROVADO', 'REJEITADO');

-- CreateEnum
CREATE TYPE "origem_dado" AS ENUM ('IMPORTACAO', 'MANUAL');

-- CreateEnum
CREATE TYPE "tipo_importacao" AS ENUM ('ANALISE', 'IMPORTACAO');

-- CreateEnum
CREATE TYPE "status_importacao" AS ENUM ('EM_ANDAMENTO', 'CONCLUIDA', 'CONCLUIDA_COM_ERROS', 'FALHOU');

-- CreateEnum
CREATE TYPE "resultado_item_importacao" AS ENUM ('CRIADO', 'ATUALIZADO', 'INALTERADO', 'IGNORADO', 'ERRO');

-- CreateEnum
CREATE TYPE "status_correspondencia" AS ENUM ('EXATA', 'SUGERIDA', 'AMBIGUA', 'SEM_CORRESPONDENCIA', 'CONFIRMADA', 'REJEITADA');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "categoria_info_comercial" ADD VALUE 'INFRAESTRUTURA';
ALTER TYPE "categoria_info_comercial" ADD VALUE 'SERVICO';
ALTER TYPE "categoria_info_comercial" ADD VALUE 'ESTACIONAMENTO';

-- DropIndex
DROP INDEX "infos_comerciais_empreendimento_id_categoria_chave_book_id_key";

-- AlterTable
ALTER TABLE "aliases_empreendimento" ADD COLUMN     "chave_comparacao" VARCHAR(200) NOT NULL DEFAULT '',
ADD COLUMN     "status_revisao" "status_revisao" NOT NULL DEFAULT 'PENDENTE';

-- AlterTable
ALTER TABLE "books_empreendimento" ADD COLUMN     "metodo_extracao" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "nome_arquivo" VARCHAR(260),
ADD COLUMN     "paginas" INTEGER,
ADD COLUMN     "substituido_em" TIMESTAMPTZ(3),
ADD COLUMN     "versao_extrator" VARCHAR(20),
ADD COLUMN     "vigente" BOOLEAN NOT NULL DEFAULT true,
ALTER COLUMN "tamanho_bytes" SET DATA TYPE BIGINT;

-- AlterTable
ALTER TABLE "empreendimentos" ADD COLUMN     "bairro" VARCHAR(120),
ADD COLUMN     "campos_manuais" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "descricao" TEXT,
ADD COLUMN     "endereco" VARCHAR(300),
ADD COLUMN     "fontes" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "importado_em" TIMESTAMPTZ(3),
ADD COLUMN     "link_oficial" VARCHAR(500),
ADD COLUMN     "nome_comercial" VARCHAR(200),
ADD COLUMN     "observacao_revisao" TEXT,
ADD COLUMN     "origem_dados" "origem_dado" NOT NULL DEFAULT 'IMPORTACAO',
ADD COLUMN     "pavimentos_texto" VARCHAR(200),
ADD COLUMN     "pendencias" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "previsao_entrega" DATE,
ADD COLUMN     "previsao_entrega_texto" VARCHAR(80),
ADD COLUMN     "quantidade_pavimentos" INTEGER,
ADD COLUMN     "quantidade_torres" INTEGER,
ADD COLUMN     "quantidade_unidades" INTEGER,
ADD COLUMN     "resumo_comercial" TEXT,
ADD COLUMN     "revisado_em" TIMESTAMPTZ(3),
ADD COLUMN     "revisado_por" VARCHAR(120),
ADD COLUMN     "slug" VARCHAR(120),
ADD COLUMN     "status_revisao" "status_revisao" NOT NULL DEFAULT 'PENDENTE';

-- AlterTable
ALTER TABLE "infos_comerciais" DROP COLUMN "verificado",
ADD COLUMN     "conferir" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "importado_em" TIMESTAMPTZ(3),
ADD COLUMN     "motivo_conferencia" VARCHAR(300),
ADD COLUMN     "origem" "origem_dado" NOT NULL DEFAULT 'IMPORTACAO',
ADD COLUMN     "paginas" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "status_revisao" "status_revisao" NOT NULL DEFAULT 'PENDENTE';

-- CreateTable
CREATE TABLE "tipologias" (
    "id" UUID NOT NULL,
    "empreendimento_id" UUID NOT NULL,
    "book_id" UUID,
    "chave" VARCHAR(160) NOT NULL,
    "rotulo" VARCHAR(200) NOT NULL,
    "tipo" VARCHAR(40),
    "area_privativa_m2" DECIMAL(8,2),
    "quartos" SMALLINT,
    "suites" SMALLINT,
    "vagas" SMALLINT,
    "unidades" INTEGER,
    "descricao" TEXT,
    "trecho" VARCHAR(400),
    "paginas" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "confianca" DECIMAL(3,2),
    "conferir" BOOLEAN NOT NULL DEFAULT false,
    "motivo_conferencia" VARCHAR(300),
    "status_revisao" "status_revisao" NOT NULL DEFAULT 'PENDENTE',
    "origem" "origem_dado" NOT NULL DEFAULT 'IMPORTACAO',
    "importado_em" TIMESTAMPTZ(3),
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tipologias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "correspondencias_portal" (
    "id" UUID NOT NULL,
    "texto_portal" VARCHAR(200) NOT NULL,
    "texto_normalizado" VARCHAR(200) NOT NULL,
    "empreendimento_id" UUID,
    "status" "status_correspondencia" NOT NULL DEFAULT 'SEM_CORRESPONDENCIA',
    "pontuacao" DECIMAL(4,3),
    "candidatos" JSONB NOT NULL DEFAULT '[]',
    "ocorrencias" INTEGER NOT NULL DEFAULT 1,
    "primeira_vez_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ultima_vez_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmado_em" TIMESTAMPTZ(3),
    "confirmado_por" VARCHAR(120),

    CONSTRAINT "correspondencias_portal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "importacoes_books" (
    "id" UUID NOT NULL,
    "tipo" "tipo_importacao" NOT NULL,
    "status" "status_importacao" NOT NULL DEFAULT 'EM_ANDAMENTO',
    "iniciada_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "concluida_em" TIMESTAMPTZ(3),
    "total_arquivos" INTEGER NOT NULL DEFAULT 0,
    "criados" INTEGER NOT NULL DEFAULT 0,
    "atualizados" INTEGER NOT NULL DEFAULT 0,
    "inalterados" INTEGER NOT NULL DEFAULT 0,
    "ignorados" INTEGER NOT NULL DEFAULT 0,
    "erros" INTEGER NOT NULL DEFAULT 0,
    "versao_extrator" VARCHAR(20),
    "parametros" JSONB NOT NULL DEFAULT '{}',
    "resumo" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "importacoes_books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "itens_importacao_book" (
    "id" UUID NOT NULL,
    "importacao_id" UUID NOT NULL,
    "arquivo" VARCHAR(260) NOT NULL,
    "hash_arquivo" CHAR(64),
    "empreendimento_id" UUID,
    "resultado" "resultado_item_importacao" NOT NULL,
    "detalhes" JSONB NOT NULL DEFAULT '{}',
    "erro" TEXT,
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "itens_importacao_book_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tipologias_empreendimento_id_status_revisao_idx" ON "tipologias"("empreendimento_id", "status_revisao");

-- CreateIndex
CREATE UNIQUE INDEX "tipologias_empreendimento_id_chave_key" ON "tipologias"("empreendimento_id", "chave");

-- CreateIndex
CREATE UNIQUE INDEX "correspondencias_portal_texto_normalizado_key" ON "correspondencias_portal"("texto_normalizado");

-- CreateIndex
CREATE INDEX "correspondencias_portal_status_idx" ON "correspondencias_portal"("status");

-- CreateIndex
CREATE INDEX "correspondencias_portal_empreendimento_id_idx" ON "correspondencias_portal"("empreendimento_id");

-- CreateIndex
CREATE INDEX "importacoes_books_iniciada_em_idx" ON "importacoes_books"("iniciada_em" DESC);

-- CreateIndex
CREATE INDEX "itens_importacao_book_empreendimento_id_idx" ON "itens_importacao_book"("empreendimento_id");

-- CreateIndex
CREATE UNIQUE INDEX "itens_importacao_book_importacao_id_arquivo_key" ON "itens_importacao_book"("importacao_id", "arquivo");

-- CreateIndex
CREATE INDEX "aliases_empreendimento_chave_comparacao_idx" ON "aliases_empreendimento"("chave_comparacao");

-- CreateIndex
CREATE INDEX "books_empreendimento_hash_arquivo_idx" ON "books_empreendimento"("hash_arquivo");

-- CreateIndex
CREATE UNIQUE INDEX "empreendimentos_slug_key" ON "empreendimentos"("slug");

-- CreateIndex
CREATE INDEX "empreendimentos_status_revisao_idx" ON "empreendimentos"("status_revisao");

-- CreateIndex
CREATE INDEX "infos_comerciais_empreendimento_id_status_revisao_idx" ON "infos_comerciais"("empreendimento_id", "status_revisao");

-- CreateIndex
CREATE UNIQUE INDEX "infos_comerciais_empreendimento_id_categoria_chave_key" ON "infos_comerciais"("empreendimento_id", "categoria", "chave");

-- AddForeignKey
ALTER TABLE "tipologias" ADD CONSTRAINT "tipologias_empreendimento_id_fkey" FOREIGN KEY ("empreendimento_id") REFERENCES "empreendimentos"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tipologias" ADD CONSTRAINT "tipologias_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books_empreendimento"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "correspondencias_portal" ADD CONSTRAINT "correspondencias_portal_empreendimento_id_fkey" FOREIGN KEY ("empreendimento_id") REFERENCES "empreendimentos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_importacao_book" ADD CONSTRAINT "itens_importacao_book_importacao_id_fkey" FOREIGN KEY ("importacao_id") REFERENCES "importacoes_books"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "itens_importacao_book" ADD CONSTRAINT "itens_importacao_book_empreendimento_id_fkey" FOREIGN KEY ("empreendimento_id") REFERENCES "empreendimentos"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- =============================================================================
-- Regras adicionais (não expressáveis no schema Prisma)
-- =============================================================================
ALTER TABLE "empreendimentos"
  ADD CONSTRAINT "empreendimentos_slug_ck" CHECK ("slug" IS NULL OR "slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT "empreendimentos_quantidades_ck" CHECK (
    ("quantidade_torres" IS NULL OR "quantidade_torres" BETWEEN 1 AND 100) AND
    ("quantidade_unidades" IS NULL OR "quantidade_unidades" BETWEEN 1 AND 100000) AND
    ("quantidade_pavimentos" IS NULL OR "quantidade_pavimentos" BETWEEN 1 AND 300)),
  ADD CONSTRAINT "empreendimentos_link_ck" CHECK ("link_oficial" IS NULL OR "link_oficial" ~* '^https?://');

ALTER TABLE "tipologias"
  ADD CONSTRAINT "tipologias_area_ck" CHECK ("area_privativa_m2" IS NULL OR ("area_privativa_m2" > 0 AND "area_privativa_m2" < 100000)),
  ADD CONSTRAINT "tipologias_comodos_ck" CHECK (
    ("quartos" IS NULL OR "quartos" BETWEEN 0 AND 30) AND
    ("suites" IS NULL OR "suites" BETWEEN 0 AND 30) AND
    ("vagas" IS NULL OR "vagas" BETWEEN 0 AND 30) AND
    ("unidades" IS NULL OR "unidades" >= 1) AND
    ("quartos" IS NULL OR "suites" IS NULL OR "suites" <= "quartos")),
  ADD CONSTRAINT "tipologias_confianca_ck" CHECK ("confianca" IS NULL OR ("confianca" >= 0 AND "confianca" <= 1));

ALTER TABLE "correspondencias_portal"
  ADD CONSTRAINT "correspondencias_portal_pontuacao_ck" CHECK ("pontuacao" IS NULL OR ("pontuacao" >= 0 AND "pontuacao" <= 1)),
  ADD CONSTRAINT "correspondencias_portal_ocorrencias_ck" CHECK ("ocorrencias" >= 1),
  -- Status que permitem uso exigem um empreendimento associado.
  ADD CONSTRAINT "correspondencias_portal_associacao_ck" CHECK (
    "status" NOT IN ('EXATA', 'CONFIRMADA', 'SUGERIDA') OR "empreendimento_id" IS NOT NULL);
