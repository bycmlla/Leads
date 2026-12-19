-- Nova automação "registro_portal" (fase e anotação no GO CRM após o primeiro contato).
-- Apenas amplia a lista aceita; nenhum dado é alterado.
ALTER TABLE "automacoes_corretor" DROP CONSTRAINT "automacoes_corretor_chave_ck";
ALTER TABLE "automacoes_corretor"
  ADD CONSTRAINT "automacoes_corretor_chave_ck" CHECK ("chave" IN ('monitoramento_portal', 'manter_online', 'aceite_automatico', 'captura_dados', 'armazenamento', 'identificacao_empreendimento', 'geracao_mensagens', 'envio_whatsapp', 'registro_portal', 'notificacoes_telegram', 'lembretes'));
