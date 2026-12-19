# Primeiro acesso e integrações

## 1. Primeiro administrador
Na pasta `backend` (ou no Shell do serviço no Render):
```bash
npm run admin:criar -- --nome "Nome" --email "email@empresa.com"
```
A senha temporária aparece uma única vez. Entre em **`/admin/login`** no endereço do frontend e troque em **Meu perfil**. Salve esse link: a tela pública (`/login`) oferece somente o acesso da corretora. Os demais corretores e administradores são cadastrados pelo painel. O e-mail cadastrado é o login; a senha inicial é gerada no cadastro e pode ser alterada em **Meu perfil**.

## 2. Portal GO
1. No servidor, defina `PORTAL_URL` (ou `link`) com a URL de login do portal.
2. Em **Conexões → Portal GO**, informe usuário e senha do corretor. Eles são cifrados (AES-256-GCM) antes de ir para o banco.
3. Clique em **Testar conexão**.

Se o portal pedir CAPTCHA ou código de verificação, a automação para e mostra "aguardando intervenção". Ela não tenta contornar.

## 3. WhatsApp (API oficial da Meta)
1. No servidor, defina `PUBLIC_API_URL`, `WHATSAPP_VERIFY_TOKEN` (um texto escolhido por você) e `WHATSAPP_APP_SECRET` (painel da Meta → Configurações do app).
2. Na Meta, configure o webhook com a URL `<PUBLIC_API_URL>/api/webhooks/whatsapp`, o mesmo token de verificação e o campo `messages`.
3. Em **Conexões → WhatsApp**, informe Phone Number ID, WABA ID e token de acesso permanente.
4. Crie o modelo (template) na Meta e aguarde a aprovação. Em **Mensagens**, informe o nome do template aprovado. Só modelos aprovados são enviados automaticamente.

Uma mensagem só aparece como *Enviada* quando a Meta devolve o identificador dela. *Entregue*, *Lida* e *Falhou* dependem do webhook. Abrir o WhatsApp manualmente não marca nada como enviado.

## 4. Telegram
Crie um bot no @BotFather, envie uma mensagem para ele e informe o token e o Chat ID em **Conexões → Telegram**. Use **Notificação de teste** para conferir.

## 5. Ativar as automações
1. Em **Automações**, escolha o corretor e ligue as automações desejadas.
2. Confira os **Horários**. Corretor novo já começa em **24 horas, todos os dias**; férias e pausas continuam valendo.
3. Clique em **Iniciar operação**. O estado fica salvo no banco e volta sozinho depois de reiniciar o servidor.

Deixe apenas **um** servidor com automações ligadas por banco. Na máquina local, use `AUTOMACOES_ATIVAS=false` quando o servidor de produção estiver operando.

### O que acontece com cada lead
1. A oferta chega e o robô clica em **Aceitar** na janela do próprio portal. Se a oferta foi perdida (reinício, queda de rede), ele tenta de novo ao abrir a ficha.
2. O nome do empreendimento vindo do portal é comparado com o cadastro. Diferença só de acento, maiúsculas ou sigla do estado ("Mood BA Sol Bahia" = "Mood Sol Bahia") é aceita. Na dúvida, o cliente recebe a mensagem genérica e o painel avisa **Empreendimento não reconhecido**.
3. A mensagem usa `{informacoes}`: plantas, metragem, local e destaques **aprovados** daquele book. O que falta no book simplesmente não aparece. Para escrever o texto à mão, edite o **Resumo curto** do empreendimento.

Para confirmar um nome não reconhecido: `npm run emp:confirmar`.

### Se o portal cair
O robô tenta de novo sozinho, com intervalo de até 5 minutos, e avisa no painel e no Telegram. Ele só para e espera uma pessoa em dois casos: verificação humana (CAPTCHA ou código) ou login recusado 3 vezes, para não bloquear a conta.

## 6. Liberar as ações reais
Faça nesta ordem, com autorização formal da corretora:

1. **Somente leitura.** Com as duas travas em `false`, confirme que o monitoramento fica conectado e estável.
2. **WhatsApp.** Defina `WHATSAPP_ENVIO_REAL=true`, reinicie e envie uma mensagem de teste para um número da equipe.
3. **Portal.** Defina `PORTAL_ACOES_REAIS=true`, reinicie e ligue primeiro só **Manter status Online**. Depois, ligue **Aceite automático** e acompanhe o primeiro lead ao vivo.

> O aceite foi escrito a partir do código do portal, mas **ainda não foi validado com um lead real**. O sistema só registra "aceito" quando o próprio portal confirma. Enquanto estiver em somente leitura o robô não fica Online, e por isso a roleta não deve entregar leads a ele.

Para voltar atrás, retorne a trava para `false` e reinicie, ou use **Pausar operação** no painel.
