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
4. Crie os templates na Meta e aguarde a aprovação. Em **Mensagens** (tela da corretora), informe o nome de cada template e use **Consultar a Meta** para trazer a situação. Só modelos aprovados são enviados automaticamente.

**Templates necessários.** Cada corretora tem três modelos:
- **Mensagem padrão**, com imagens e link: na Meta, um template com **cabeçalho de imagem** e as variáveis do corpo na mesma ordem do texto do CRM.
- **Reserva**, sem imagens e sem link: usada quando o empreendimento ainda não tem link ou imagens cadastrados.
- **Genérica**, sem empreendimento: usada quando o empreendimento não é reconhecido.

A Meta não aceita variável no começo ou no fim do texto, nem valores com quebra de linha: o CRM confere isso antes de mandar. Um template leva **uma** imagem, a principal. As demais só poderiam ir depois que o cliente responder (janela de 24 h) ou num template de carrossel; hoje elas não são enviadas, e o histórico do cliente registra isso.

**Editar um modelo aprovado** não interrompe o envio. O texto novo vira uma *nova versão em edição*; a versão aprovada continua sendo enviada até a nova ser aprovada na Meta. **Descartar nova versão** volta ao texto aprovado. Modelos podem ser duplicados e excluídos; a mensagem padrão não é excluída, mas outro modelo pode ser definido como padrão.

Uma mensagem só aparece como *Enviada* quando a Meta devolve o identificador dela. *Entregue*, *Lida* e *Falhou* dependem do webhook. Abrir o WhatsApp manualmente não marca nada como enviado.

**Primeiro contato.** A mensagem é um template da categoria Marketing: a Meta exige aprovação prévia e que o cliente tenha autorizado o contato. Confirme com a Moura Dubeux que o formulário dos anúncios pede essa autorização.

**Materiais do empreendimento.** Em **Empreendimentos → (nome) → Dados → Materiais para o WhatsApp**:
- **Link do site** (`{link_empreendimento}`), sempre https. Os 54 links de mdioneimoveis.com.br são associados com `npm run emp:links` (veja [deploy-render.md](deploy-render.md)).
- **Descrição para o WhatsApp** (`{descricao_whatsapp}`). Quando preenchida, também passa à frente do resumo em `{informacoes}`.
- **Imagens**, guardadas no Cloudinary (JPG ou PNG, até 5 MB). Defina a principal, a ordem e quais vão no WhatsApp. Sem as variáveis do Cloudinary no servidor, só dá para adicionar imagens que já estão lá, pelo endereço.

Cada mensagem leva só os materiais do próprio empreendimento. Se faltar link ou imagem, vai a mensagem de **reserva**, só com informações confirmadas, e o CRM registra a pendência no histórico do cliente e nas notificações.

**Respostas.** O mesmo webhook (campo `messages`) recebe o que o cliente escreve. A resposta aparece na ficha do cliente, no indicador **Clientes que responderam**, nas notificações e no Telegram. O sistema não responde: quem continua é a corretora. Quem escreve "parar", "sair" ou "não quero receber" não recebe mais mensagem automática.

**Falhas.** O envio tem fila própria no banco. WhatsApp fora do ar não atrapalha o aceite, e as mensagens esperam a volta. Se o servidor cair no meio de um envio, a mensagem fica como falha, com o aviso para conferir a conversa: ela não é repetida sozinha.

## 4. Telegram
Crie um bot no @BotFather, envie uma mensagem para ele e informe o token e o Chat ID em **Conexões → Telegram**. Use **Notificação de teste** para conferir.

## 5. Ativar as automações
1. Em **Automações**, escolha o corretor e ligue as automações desejadas. A corretora também liga o aceite pela **Visão geral**, no cartão **Aceite automático de leads** (abaixo).
2. Confira os **Horários**. Corretor novo já começa em **24 horas, todos os dias**; férias e pausas continuam valendo.
3. Clique em **Iniciar operação**. O estado fica salvo no banco e volta sozinho depois de reiniciar o servidor.

Deixe apenas **um** servidor com automações ligadas por banco. Na máquina local, use `AUTOMACOES_ATIVAS=false` quando o servidor de produção estiver operando.

### Aceite automático: modos e plantões
No cartão **Aceite automático de leads** a corretora escolhe:
- **Ativado 24h**: aceita a qualquer hora (férias e pausas continuam valendo).
- **Desativado**: não aceita. O robô fica offline no portal.
- **Apenas nos plantões**: aceita só dentro dos plantões cadastrados ali. Cada plantão tem data, início e fim, no horário de Brasília. Fim antes do início significa que termina no dia seguinte, até 24 h. Plantões sobrepostos ou no passado não são aceitos. Os horários semanais da tela **Horários** não valem nesse modo; férias, sim.

Ao ativar, o CRM liga sozinho o que o aceite precisa (monitoramento e presença no portal). O cartão mostra a escolha salva e, separado, o que está acontecendo agora. Por exemplo: captando leads, conectando ao GO MD, aguardando o próximo plantão, ou sem conexão com o GO MD. Enquanto `PORTAL_ACOES_REAIS` estiver desligado, a escolha é salva e o cartão avisa que o aceite ainda não foi liberado pelo suporte.

### O que acontece com cada lead
1. A oferta chega e o robô clica em **Aceitar** na janela "Novo Lead para ser aceito!" do próprio portal. Se a oferta foi perdida (reinício, queda de rede), ele tenta de novo ao abrir a ficha.
2. Nome, telefone e empreendimento vêm da lista de oportunidades. **Com o envio do WhatsApp ligado**, outra fila também abre a ficha e procura o cliente em **Meus Leads** pelo código dele, para confirmar telefone e e-mail. Ficha de lead antigo nunca é aberta.
3. O nome do empreendimento vindo do portal é comparado com o cadastro. Diferença só de acento, maiúsculas ou sigla do estado ("Mood BA Sol Bahia" = "Mood Sol Bahia") é aceita. Na dúvida, o cliente recebe a mensagem genérica e o painel avisa **Empreendimento não reconhecido**.
4. A mensagem usa `{informacoes}`: plantas, metragem, local e destaques **aprovados** daquele book. O que falta no book simplesmente não aparece. Para escrever o texto à mão, edite o **Resumo curto** do empreendimento.
5. Com o envio ligado, a mensagem vai pelo WhatsApp. Com o envio desligado, ela fica pronta na ficha do cliente.
6. Com **Registro no GO CRM** ligado, logo depois do aceite e da leitura dos dados, a fase muda para *Lead* / "Lead em tentativa de contato", **antes** do WhatsApp. A anotação "Tentativa de contato" só é feita depois de uma tentativa real de envio. Fase mais avançada nunca volta, e nada é registrado duas vezes, nem depois de reiniciar.

Lead aceito à mão pela corretora segue os passos 2 a 6. Se ele chegou há menos de 24 h mas já está "em tentativa de contato" ou mais adiante no portal, a mensagem fica **pronta na ficha** para a corretora enviar, sem envio automático. Lead antigo é só importado: não recebe mensagem. Para preparar a mensagem de leads recentes que ficaram sem ela: `npm run leads:mensagens` (simulação) e `npm run leads:mensagens -- --aplicar`.

Enquanto o empreendimento não tem imagens, vai o modelo **com link (sem imagens)**; sem link, o de **reserva**.

Para confirmar um nome não reconhecido: `npm run emp:confirmar`.

### Se o portal cair
O robô tenta de novo sozinho, com intervalo de até 5 minutos, e avisa no painel e no Telegram. Ele só para e espera uma pessoa em dois casos: verificação humana (CAPTCHA ou código) ou login recusado 3 vezes, para não bloquear a conta.

## 6. Liberar as ações reais
Faça nesta ordem, com autorização formal da corretora:

1. **Somente leitura.** Com as duas travas em `false`, confirme que o monitoramento fica conectado e estável.
2. **Portal.** Defina `PORTAL_ACOES_REAIS=true`, reinicie e ligue **Aceite automático** (ele liga junto **Manter status Online**). Acompanhe o primeiro lead ao vivo.
3. **WhatsApp.** Defina `WHATSAPP_ENVIO_REAL=true`, reinicie e envie uma mensagem de teste para um número da equipe. Só então ligue **Envio automático pelo WhatsApp**.
4. **Registro no GO CRM.** Ligue por último e confira a primeira ficha alterada.

> O aceite foi escrito a partir do código do portal, mas **ainda não foi validado com um lead real**. O sistema só registra "aceito" quando o próprio portal confirma. Enquanto estiver em somente leitura o robô não fica Online, e por isso a roleta não deve entregar leads a ele.

Para voltar atrás, retorne a trava para `false` e reinicie, ou use **Pausar operação** no painel.
