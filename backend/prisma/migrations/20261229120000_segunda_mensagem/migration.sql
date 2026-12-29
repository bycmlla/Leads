-- Primeiro contato em duas mensagens: a apresentação (com as imagens) e, logo depois, o link do empreendimento.
-- As duas ficam no mesmo registro: é um contato só, com uma etapa a mais. Só acrescenta colunas vazias, então a versão
-- anterior do servidor continua funcionando com o banco já atualizado.

ALTER TABLE "modelos_whatsapp"
    ADD COLUMN "segunda_mensagem" TEXT,
    ADD COLUMN "segunda_mensagem_em_edicao" TEXT;

ALTER TABLE "mensagens_whatsapp"
    ADD COLUMN "segunda_texto" TEXT,
    ADD COLUMN "segunda_status" "status_mensagem",
    ADD COLUMN "segunda_provedor_id" VARCHAR(160),
    ADD COLUMN "segunda_enviada_em" TIMESTAMPTZ(3),
    ADD COLUMN "segunda_erro_codigo" VARCHAR(40),
    ADD COLUMN "segunda_erro" TEXT;

CREATE UNIQUE INDEX "mensagens_whatsapp_segunda_provedor_id_key" ON "mensagens_whatsapp"("segunda_provedor_id");
