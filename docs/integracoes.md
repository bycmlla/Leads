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

## 3. WhatsApp
Em **Conexões → WhatsApp → Configurar**, escolha como as mensagens saem. A troca vale para os próximos leads, e as credenciais de cada API continuam salvas. Custos, riscos e o erro 131031: [whatsapp-alternativas.md](whatsapp-alternativas.md).

### WhatsApp da corretora (QR Code)
O número da corretora envia sozinho o primeiro contato e continua funcionando no celular. Não é a API oficial: o WhatsApp pode limitar ou banir o número ([riscos](whatsapp-alternativas.md)).

**Conectar.** A corretora abre **Meu WhatsApp** no painel. O administrador chega à mesma tela por **Conexões → WhatsApp → Conectar número**.
1. Escolha **QR Code** (no computador, com o celular na mão) ou **Código de 8 caracteres** (no próprio celular).
2. No celular: WhatsApp → **Aparelhos conectados** → **Conectar um aparelho**. Aponte para o QR Code ou toque em **Conectar com número de telefone** e digite o código.
3. O número aparece na tela. Dali em diante a sessão fica guardada no banco, cifrada, e volta sozinha depois de reinícios e deploys.

A sessão usa a `APP_ENCRYPTION_KEY` do servidor. Se a chave mudar, é preciso conectar de novo. Cada corretora tem a própria sessão. O WhatsApp desconecta os aparelhos quando o celular principal passa cerca de 14 dias sem ser usado.

**Indicador**, na tela inicial da corretora e na da administração:

| | Significado |
|---|---|
| 🟢 Conectado | Pronto para enviar |
| 🟡 Reconectando | Caiu e está tentando voltar sozinho |
| 🔴 Desconectado | Envio interrompido. As mensagens esperam na fila |
| ⚪ Não configurado | Nenhum WhatsApp vinculado |

**Se cair.** O sistema tenta voltar sozinho, sem parar. Depois de 2 minutos sem sucesso, avisa **uma vez** a corretora e os administradores, por e-mail, no painel e no Telegram, e avisa de novo quando a conexão volta. As mensagens esperam até 24 horas; passado esse prazo, a mensagem vai pronta para a corretora decidir. Data, hora e motivo ficam em **Histórico de atividades**. Se o aparelho foi desvinculado no celular, só conectando de novo.

**O que é guardado.** O envio, as confirmações (enviada, entregue, lida, falhou) e as respostas de quem recebeu o primeiro contato. As demais conversas da corretora não são lidas nem guardadas.

#### Modo de teste (padrão)
Enquanto ele estiver ativo, **nada sai sozinho para os clientes**. O cliente só recebe quando uma pessoa envia: pelo botão **Enviar pelo WhatsApp** da ficha ou pelo teste abaixo. Quem envia é sempre o WhatsApp conectado. A regra é conferida antes de preparar e de novo na hora de sair.

1. Na administração, abra **Conexões** e toque em **Testar envio com último lead aceito**, no cartão **Teste de envio**. A corretora não vê essa opção. Não é preciso ligar `WHATSAPP_ENVIO_REAL`.
2. Confira a prévia: nome, telefone e os balões das duas mensagens, com as imagens e o link. Só depois de confirmar elas saem.

É um envio de verdade: vai para o celular do cliente do último lead aceito que não foi descartado, fica registrado na ficha dele e conta no limite do dia. Se ele já recebeu, o teste não repete.

Para testar sem falar com um cliente, defina no servidor `WHATSAPP_TESTE_NUMERO`, com DDI e DDD (ex.: `+5571999999999`), com um número **diferente do conectado**. A janela passa a oferecer também **Número de teste**.

Com o número de teste, o último lead aceito serve apenas para escolher empreendimento, imagens e modelo. O nome vira "Cliente", e nada muda no cadastro, no histórico nem no Portal GO.

#### Modo produção
1. Com o teste aprovado, defina `WHATSAPP_ENVIO_REAL=true` no servidor e reinicie. Sem isso, o modo produção fica bloqueado.
2. Em **Conexões → WhatsApp → Modo e limite**, escolha **Modo produção**, confirme a autorização dos clientes e salve. As automações de mensagem e de envio são ligadas junto.

**Todo lead aceito e não descartado** recebe as duas mensagens sozinho, dentro dos plantões, sem depender do Telegram nem de confirmação: o que o robô aceitou, o que a corretora aceitou à mão e o que outro servidor aceitou no mesmo banco. Cada cliente recebe uma vez. Leads anteriores a esse momento ficam de fora. O limite começa em **10 primeiros contatos por dia** e muda na mesma tela; o que passar espera o dia seguinte. Para parar, volte ao **Modo de teste**.

**Duas mensagens, um contato.** O primeiro contato sai em duas etapas:
1. a apresentação da corretora e as informações do empreendimento, com as imagens;
2. o link do empreendimento, sozinho, logo depois.

A segunda só sai quando o WhatsApp aceita a primeira, e as duas contam como **um** contato no limite do dia. Se algo falhar entre elas, só a segunda é retomada: a primeira nunca se repete. Se o WhatsApp não confirmar uma das duas, ela não é reenviada sozinha, e a ficha e as notificações avisam. A segunda é cancelada se, nesse meio-tempo, o cliente pedir para parar, o lead for descartado ou o modo de teste for ligado. Empreendimento sem link cadastrado recebe só a primeira. A saudação (bom dia, boa tarde, boa noite) é a da hora do envio.

Os dois textos são editados separadamente em **Mensagens**, na administração, com a prévia em balões.

#### Alertas por e-mail (Resend)
1. Crie a conta em <https://resend.com>, cadastre um domínio seu e publique os registros DNS que ele mostrar. Sem domínio verificado, o Resend só entrega para o e-mail do dono da conta.
2. No servidor, defina `RESEND_API_KEY`, `EMAIL_REMETENTE` (ex.: `Dione CRM <avisos@seudominio.com.br>`) e `PAINEL_URL`, o endereço do painel, usado no botão **Reconectar meu WhatsApp**.
3. `ALERTA_EMAILS` é opcional: outros endereços que também recebem os alertas, separados por vírgula.

Os e-mails vão para o endereço de login da corretora e dos administradores. O botão abre a tela de conexão; quem não estiver com a sessão aberta faz login antes. A queda do servidor inteiro é avisada por fora: [deploy-render.md](deploy-render.md), seção 6.

### Envio assistido (sem API)
O CRM prepara tudo e a corretora envia do próprio celular.

1. Configure o Telegram (seção 4) e ligue **Notificações pelo Telegram** em **Automações**. Sem ele, o aviso chega só no sino do painel.
2. No servidor, defina `PUBLIC_API_URL` com https. É o endereço do botão que abre a mensagem.
3. Em **Conexões → WhatsApp**, escolha **Envio assistido**. Em **Automações**, deixe ligada a **Geração de mensagens personalizadas**. `WHATSAPP_ENVIO_REAL` pode ficar em `false`.

A cada lead aceito, a corretora recebe a foto do empreendimento e o botão **Enviar pelo WhatsApp**. Ele abre a mensagem pronta; dali ela vai para a conversa, com o texto preenchido, e toca em enviar. Depois toca em **Já enviei**, ali ou na ficha do cliente. É esse toque que registra o contato: abrir a página ou o WhatsApp não marca nada. O link vale 48 horas e dá acesso só àquela mensagem.

**Imagem.** O WhatsApp não deixa um link anexar arquivo. Há duas formas:
- a corretora abre a imagem na página da mensagem, salva e anexa na conversa;
- com `LINK_PREVIA_URL`, o link do empreendimento passa a mostrar a foto na prévia da conversa e leva à mesma página do site. Use um endereço da corretora (ex.: `https://link.seusite.com.br`) apontado para esta API, porque o cliente vê esse endereço.

**Texto.** No envio assistido as duas mensagens vão juntas, em um texto só. Para mudar, use **Mensagens**, na administração.

### API oficial da Meta
1. No servidor, defina `PUBLIC_API_URL`, `WHATSAPP_VERIFY_TOKEN` (um texto escolhido por você) e `WHATSAPP_APP_SECRET` (painel da Meta → Configurações do app).
2. Na Meta, configure o webhook com a URL `<PUBLIC_API_URL>/api/webhooks/whatsapp`, o mesmo token de verificação e o campo `messages`.
3. Em **Conexões → WhatsApp**, escolha **API oficial da Meta** e informe Phone Number ID, WABA ID e token de acesso permanente.
4. Crie os templates na Meta e aguarde a aprovação. Em **Mensagens** (administração), informe o nome de cada template e use **Consultar a Meta** para trazer a situação. Só modelos aprovados são enviados automaticamente.

### API oficial pela 360dialog
Mesmos templates e mesmas regras, com o número mantido no WhatsApp Business do celular (coexistência). O serviço é pago e **ainda não foi validado com uma conta real**.

1. No servidor, defina `WHATSAPP_WEBHOOK_SEGREDO` com um texto longo e aleatório.
2. Em **Conexões → WhatsApp**, escolha **API oficial pela 360dialog** e informe a chave da API e o Phone Number ID.
3. Na 360dialog, cadastre o webhook `<PUBLIC_API_URL>/api/webhooks/whatsapp/360dialog` com o cabeçalho `Authorization: Bearer <WHATSAPP_WEBHOOK_SEGREDO>`.

### Regras das duas APIs
**Templates necessários.** Cada corretora tem três modelos:
- **Mensagem padrão**, com imagens e link: na Meta, um template com **cabeçalho de imagem** e as variáveis do corpo na mesma ordem do texto do CRM.
- **Reserva**, sem imagens: usada quando o empreendimento ainda não tem imagens cadastradas.
- **Genérica**, sem empreendimento: usada quando o empreendimento não é reconhecido.

Na API da Meta a primeira e a segunda mensagem são **um template só**: junte os dois textos, com uma linha em branco entre eles, em até 1.024 caracteres. Os textos padrão terminam com uma variável, então acrescente uma frase fixa no fim antes de mandar para aprovação.

A Meta não aceita variável no começo ou no fim do texto, nem valores com quebra de linha: o CRM confere isso antes de mandar. Um template leva **uma** imagem, a principal. As demais só poderiam ir depois que o cliente responder (janela de 24 h) ou num template de carrossel; hoje elas não são enviadas, e o histórico do cliente registra isso.

**Editar um modelo aprovado** não interrompe o envio. O texto novo vira uma *nova versão em edição*; a versão aprovada continua sendo enviada até a nova ser aprovada na Meta. **Descartar nova versão** volta ao texto aprovado. Modelos podem ser duplicados e excluídos; a mensagem padrão não é excluída, mas outro modelo pode ser definido como padrão.

Uma mensagem só aparece como *Enviada* quando a Meta devolve o identificador dela. *Entregue*, *Lida* e *Falhou* dependem do webhook. Abrir o WhatsApp manualmente não marca nada como enviado; para registrar um envio feito pelo celular, use **Já enviei** na ficha do cliente.

**Primeiro contato.** A mensagem é um template da categoria Marketing: a Meta exige aprovação prévia e que o cliente tenha autorizado o contato. Confirme com a Moura Dubeux que o formulário dos anúncios pede essa autorização.

**Materiais do empreendimento.** Em **Empreendimentos → (nome) → Dados → Materiais para o WhatsApp**:
- **Link do site** (`{link_empreendimento}`), sempre https. Os 54 links de mdioneimoveis.com.br são associados com `npm run emp:links` (veja [deploy-render.md](deploy-render.md)).
- **Descrição para o WhatsApp** (`{descricao_whatsapp}`). Quando preenchida, também passa à frente do resumo em `{informacoes}`.
- **Imagens**, guardadas no Cloudinary (JPG ou PNG, até 5 MB). Defina a principal, a ordem e quais vão no WhatsApp. Sem as variáveis do Cloudinary no servidor, só dá para adicionar imagens que já estão lá, pelo endereço.

**Sincronizar a pasta do Cloudinary.** Para não cadastrar uma a uma, coloque os arquivos na pasta `empreendimentos` com o nome do empreendimento e o número: `rive01.jpg` (principal) e `rive02.jpg` (complementar). Acentos, espaços, hífens e a extensão não fazem diferença: `salvador22001.jpg` e `salvador-220-01.png` são lidos do mesmo jeito. O número precisa do zero na frente. Se houver uma imagem só, o nome pode vir sem número (`unionbahia.webp`): ela vale como a principal. São aceitos JPG, PNG e WebP (o WebP é convertido para JPG no envio). Depois, em **Empreendimentos → Imagens do Cloudinary**, use **Sincronizar imagens**.
- A imagem só é associada quando o nome corresponde a **um** empreendimento. Dúvida, repetição ou nome desconhecido fica **pendente**, e você escolhe na tela.
- Sincronizar de novo não duplica nem desfaz correções feitas à mão.
- Arquivo que sumiu da pasta deixa de ser enviado.
- As mensagens que já estavam prontas na ficha dos clientes, e ainda não foram enviadas, passam a levar as novas imagens. As que já entraram na fila de envio ficam como estavam. Nada é enviado por causa da sincronização.
- Para não enviar uma imagem, **desmarque-a** nos materiais do empreendimento. Se for só removida, ela volta na próxima sincronização.
- Remover pelo painel apaga do Cloudinary só o que foi enviado pelo painel. Os arquivos da pasta nunca são apagados.
- Outra pasta: `CLOUDINARY_PASTA`.

Cada mensagem leva só os materiais do próprio empreendimento. Se faltar imagem, vai a mensagem de **reserva**; se faltar o link, vai só a primeira mensagem. Nos dois casos o CRM registra a pendência no histórico do cliente e nas notificações.

**Respostas.** O mesmo webhook (campo `messages`) recebe o que o cliente escreve. A resposta aparece na ficha do cliente, no indicador **Clientes que responderam**, nas notificações e no Telegram. O sistema não responde: quem continua é a corretora. Quem escreve "parar", "sair" ou "não quero receber" não recebe mais mensagem automática.

**Falhas.** O envio tem fila própria no banco. WhatsApp fora do ar não atrapalha o aceite, e as mensagens esperam a volta. Se o servidor cair no meio de um envio, a mensagem fica como falha, com o aviso para conferir a conversa: ela não é repetida sozinha. Se o aviso de entrega chegar depois, a situação é corrigida.

**Conta bloqueada.** Se a API recusar o envio por causa da conta (131031, token vencido, pagamento), o envio automático é suspenso, a equipe é avisada e as mensagens passam para o envio assistido. Quando a conta volta, o automático volta sozinho. Para ver onde está o bloqueio: `npm run whatsapp:diagnostico` (só leitura).

**Testar sem a Meta:** `npm run whatsapp:simular` mostra o fluxo inteiro com banco temporário e provedor simulado.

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
2. Nome, telefone e empreendimento vêm da lista de oportunidades. **Com o envio do WhatsApp ligado ou no envio assistido**, outra fila também abre a ficha e procura o cliente em **Meus Leads** pelo código dele, para confirmar telefone e e-mail. Ficha de lead antigo nunca é aberta.
3. O nome do empreendimento vindo do portal é comparado com o cadastro. Diferença só de acento, maiúsculas ou sigla do estado ("Mood BA Sol Bahia" = "Mood Sol Bahia") é aceita. Na dúvida, o cliente recebe a mensagem genérica e o painel avisa **Empreendimento não reconhecido**.
4. A mensagem usa `{informacoes}`: plantas, metragem, local e destaques **aprovados** daquele book. O que falta no book simplesmente não aparece. Para escrever o texto à mão, edite o **Resumo curto** do empreendimento.
5. Com o envio ligado, a mensagem sai pelo WhatsApp conectado ou pela API. No envio assistido, a corretora recebe o aviso para enviar. Com o envio desligado ou em modo de teste, ela fica pronta na ficha do cliente, para enviar com um clique.
6. Com **Registro no GO CRM** ligado, logo depois do aceite e da leitura dos dados, a fase muda para *Lead* / "Lead em tentativa de contato", **antes** do WhatsApp. A anotação "Tentativa de contato" só é feita depois de uma tentativa real de envio. Fase mais avançada nunca volta, e nada é registrado duas vezes, nem depois de reiniciar.

Lead aceito à mão pela corretora segue os passos 2 a 6. Se ele chegou há menos de 24 h mas já está "em tentativa de contato" ou mais adiante no portal, a mensagem fica **pronta na ficha** para a corretora enviar, sem envio automático (com o WhatsApp conectado por QR Code em modo produção, ela sai sozinha). Lead antigo é só importado: não recebe mensagem. Para preparar a mensagem de leads recentes que ficaram sem ela: `npm run leads:mensagens` (simulação) e `npm run leads:mensagens -- --aplicar`.

Enquanto o empreendimento não tem imagens, vai o modelo **com link (sem imagens)**; sem link, só a primeira mensagem.

A ficha do cliente mostra a mensagem como ela chega: a imagem principal com o texto na legenda, depois a complementar e, em outro balão, o link. Se for sem imagens, a ficha diz por quê. O botão **Enviar pelo WhatsApp** da ficha envia na hora pelo WhatsApp conectado, com as imagens, sem abrir o aplicativo. Ela vai para o celular do cliente cadastrado no lead, com uma confirmação antes, tanto no modo de teste quanto no modo produção, e conta no limite de primeiros contatos do dia. Sem o WhatsApp conectado por QR Code, a ficha mostra **Abrir no aplicativo**, que leva só o texto.

Para confirmar um nome não reconhecido: `npm run emp:confirmar`.

### Lead descartado no Portal GO
A cada 10 minutos o robô lê a visão **Oportunidades perdidas**, sem alterar nada no portal. O lead descartado continua na lista do CRM com o status **Descartado**, o **motivo** que está no portal e a data. Ele sai de "aguardando contato", não recebe mensagem automática e pode ser filtrado em **Situação → Descartado**. Se o descarte for desfeito no portal, o lead volta a ficar ativo.

A data mostrada é a da última alteração da oportunidade no portal quando o CRM viu o descarte pela primeira vez. Para ler na hora, sem esperar o robô: `npm run leads:descartes` (simulação) e `npm run leads:descartes -- --aplicar`.

### Se o portal cair
O robô tenta de novo sozinho, com intervalo de até 5 minutos, e avisa no painel e no Telegram. Ele só para e espera uma pessoa em dois casos: verificação humana (CAPTCHA ou código) ou login recusado 3 vezes, para não bloquear a conta.

## 6. Liberar as ações reais
Faça nesta ordem, com autorização formal da corretora:

1. **Somente leitura.** Com as duas travas em `false`, confirme que o monitoramento fica conectado e estável.
2. **Portal.** Defina `PORTAL_ACOES_REAIS=true`, reinicie e ligue **Aceite automático** (ele liga junto **Manter status Online**). Acompanhe o primeiro lead ao vivo.
3. **WhatsApp.** Conecte o número e faça o teste com o último lead aceito, ainda em modo de teste. Aprovado o resultado, defina `WHATSAPP_ENVIO_REAL=true`, reinicie e ligue o **Modo produção** em **Conexões → WhatsApp → Modo e limite**.
4. **Registro no GO CRM.** Ligue por último e confira a primeira ficha alterada.

> O aceite foi escrito a partir do código do portal, mas **ainda não foi validado com um lead real**. O sistema só registra "aceito" quando o próprio portal confirma. Enquanto estiver em somente leitura o robô não fica Online, e por isso a roleta não deve entregar leads a ele.

Para voltar atrás, retorne a trava para `false` e reinicie, ou use **Pausar operação** no painel. Só o WhatsApp: volte ao **Modo de teste**.
