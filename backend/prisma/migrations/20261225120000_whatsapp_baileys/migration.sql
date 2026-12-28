-- WhatsApp da corretora conectado por QR Code/código (Baileys): situação da conexão e sessão cifrada.
-- As mensagens, o histórico de entrega e as imagens continuam nas tabelas que já existiam.

CREATE TABLE "conexoes_whatsapp" (
    "corretor_id" UUID NOT NULL,
    "estado" VARCHAR(20) NOT NULL DEFAULT 'NAO_CONFIGURADO',
    "ativa" BOOLEAN NOT NULL DEFAULT false,
    "numero" VARCHAR(20),
    "nome" VARCHAR(160),
    "motivo" VARCHAR(300),
    "conectada_em" TIMESTAMPTZ(3),
    "ultima_conexao_em" TIMESTAMPTZ(3),
    "desconectada_em" TIMESTAMPTZ(3),
    "alerta_em" TIMESTAMPTZ(3),
    "producao_desde" TIMESTAMPTZ(3),
    "ultimo_teste" JSONB,
    "instancia_id" VARCHAR(160),
    "lease_ate" TIMESTAMPTZ(3),
    "criado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conexoes_whatsapp_pkey" PRIMARY KEY ("corretor_id"),
    CONSTRAINT "conexoes_whatsapp_estado_ck" CHECK ("estado" IN ('NAO_CONFIGURADO', 'CONECTADO', 'RECONECTANDO', 'DESCONECTADO'))
);

ALTER TABLE "conexoes_whatsapp" ADD CONSTRAINT "conexoes_whatsapp_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Cada linha é uma chave da sessão, cifrada (AES-256-GCM: iv + tag + dados). O nome da chave não revela telefones.
CREATE TABLE "sessao_whatsapp" (
    "corretor_id" UUID NOT NULL,
    "chave" VARCHAR(80) NOT NULL,
    "valor" BYTEA NOT NULL,
    "atualizado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessao_whatsapp_pkey" PRIMARY KEY ("corretor_id", "chave")
);

ALTER TABLE "sessao_whatsapp" ADD CONSTRAINT "sessao_whatsapp_corretor_id_fkey" FOREIGN KEY ("corretor_id") REFERENCES "corretores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Primeiros contatos automáticos por dia: 10 por padrão, alterável no painel. Quem ainda tinha o padrão antigo (200)
-- passa para o novo; limites escolhidos à mão não mudam.
ALTER TABLE "configuracoes_corretor" ALTER COLUMN "limite_diario_mensagens" SET DEFAULT 10;
UPDATE "configuracoes_corretor" SET "limite_diario_mensagens" = 10 WHERE "limite_diario_mensagens" = 200;
