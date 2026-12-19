-- AlterTable
ALTER TABLE "empreendimentos" ADD COLUMN     "resumo_curto" VARCHAR(200);


-- Parâmetro de template do WhatsApp: sem quebras de linha/tabulação e sem 4+ espaços seguidos.
ALTER TABLE "empreendimentos"
  ADD CONSTRAINT "empreendimentos_resumo_curto_ck" CHECK ("resumo_curto" IS NULL OR ("resumo_curto" !~ '[\n\t]' AND "resumo_curto" !~ ' {4,}' AND length(btrim("resumo_curto")) > 0));
