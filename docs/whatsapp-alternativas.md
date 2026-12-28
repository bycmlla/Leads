# WhatsApp: bloqueio 131031, alternativas e recomendação

Pesquisa de dezembro de 2026. Preços e regras mudam: confira na fonte antes de contratar. O que não foi possível confirmar em fonte oficial está marcado.

## Decisão adotada

Em dezembro de 2026 o projeto passou a usar o **Baileys** (WhatsApp da corretora conectado por QR Code), por decisão de quem o administra. Ele não depende da Meta, de CNPJ nem de mensalidade, e o número continua no celular. **O risco não some com isso**: é um aplicativo não oficial, o WhatsApp proíbe esse uso nos Termos e pode restringir ou banir o número, sem aviso.

O sistema reduz a exposição, sem garantia: só fala com quem pediu informações, uma vez por cliente e empreendimento, com no máximo 10 primeiros contatos por dia, e para quando o WhatsApp sinaliza restrição na conta.

- **Se o número for restrito:** troque para **Envio assistido** em **Conexões → WhatsApp → Configurar**. Os leads continuam sendo atendidos, pelo celular.
- **Quando a Meta liberar a conta:** escolha a API oficial na mesma tela. Fila, histórico, imagens e modelos são os mesmos.

Como conectar, testar e ligar: [integracoes.md](integracoes.md), seção 3.

## Recomendação da pesquisa

1. **Agora: envio assistido.** O CRM prepara mensagem, imagem e link e avisa a corretora. Ela confere e envia do WhatsApp do próprio celular. Não depende da Meta, de CNPJ nem de contrato.
2. **Em paralelo: recurso do bloqueio** na Meta, por quem administra a conta.
3. **Depois da liberação: API oficial por um parceiro com coexistência** (por exemplo, a 360dialog, já preparada no código), em nome da corretora ou da imobiliária. É o caminho oficial em que o mesmo número envia pela API e continua no celular.

Pelo critério de risco, a pesquisa não recomenda integrações não oficiais (Evolution API, Baileys, WAHA, WPPConnect, Z-API por QR Code): quem perde, em caso de bloqueio, é o número da corretora.

## O erro 131031

A Meta descreve o código como conta **restrita ou desativada por violar uma política**, ou dados da requisição que não puderam ser verificados, o que inclui PIN de duas etapas errado ([códigos de erro](https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes)). É uma decisão sobre a conta. Mudar o código, trocar o token ou usar o ambiente de testes da mesma conta não resolve.

| Punição | Efeito |
|---|---|
| 1 a 3 dias | Não envia templates |
| 5, 7 ou 30 dias | Não envia mensagens |
| Bloqueio da conta | Sem prazo. **Só sai com recurso aceito** |
| Desativação | Permanente |

Fonte: [aplicação das políticas](https://developers.facebook.com/docs/whatsapp/overview/policy-enforcement).

### Como recorrer
1. Entre em <https://business.facebook.com> com o administrador do portfólio.
2. **Todas as ferramentas → Business Support Home → Visão geral da conta**.
3. Selecione a conta do WhatsApp e abra a violação.
4. Leia **qual política** foi citada. O texto do recurso deve responder a ela.
5. Clique em **Solicitar análise**. A Meta informa decisão em 24 a 48 horas.

A 360dialog informa um prazo de **90 dias** para recorrer ([guia](https://docs.360dialog.com/docs/resources/wabas/waba-status)); a página da Meta não cita prazo. Não deixe para depois.

Explique no recurso só o que for verdade e puder ser comprovado: contato individual com quem pediu informações, origem do lead, como o cliente autoriza, texto do template e como pede para parar. Se a violação citar outra coisa (nome, site, forma de pagamento, verificação), corrija antes.

**Para saber onde está o bloqueio** (número, conta do WhatsApp, portfólio ou aplicativo), cadastre a conta em **Conexões** e rode, na pasta `backend`:
```bash
npm run whatsapp:diagnostico
```
Só lê a situação informada pela Meta ([health_status](https://developers.facebook.com/docs/whatsapp/cloud-api/health-status)). Não envia nem grava nada.

### O que não fazer
- Abrir outro portfólio, conta ou número para o mesmo negócio enquanto há bloqueio. É contornar a restrição e pode levar à perda permanente.
- Usar documento ou CNPJ de terceiros.
- Contratar um parceiro esperando que ele destrave: na coexistência, portfólio, conta e número não podem estar restritos.

## Sem CNPJ

- **Dá para começar sem verificação da empresa**, com limite de 250 clientes diferentes em 24 horas fora da janela de atendimento ([limites](https://developers.facebook.com/docs/whatsapp/messaging-limits)). Para contatos individuais, basta.
- **Quem deve ser o dono da conta é quem fala com o cliente**: a corretora ou a imobiliária. Quem desenvolve o sistema não deve usar a própria conta para o negócio de outra pessoa.
- **CPF na verificação: não confirmado.** As páginas de documentos aceitos no Brasil não abriram na pesquisa. Pergunte à Meta ou ao parceiro.
- **Corretor de imóveis não pode ser MEI**, segundo sites de contabilidade ([Contabilizei](https://www.contabilizei.com.br/contabilidade-online/corretor-imoveis-mei/), [ContaJá](https://contaja.com.br/blog/corretor-de-imoveis-pode-ser-mei/)). As opções citadas são microempresa no Simples ou autônomo. Confirme com um contador.

## Comparação

| Opção | Oficial | Continua no celular | Custo | Risco de bloqueio |
|---|---|---|---|---|
| **Envio assistido** | Usa o aplicativo normal | Sim | Sem mensalidade | Baixo: envio humano, um a um. Denúncias de clientes ainda contam |
| **Meta direta** | Sim | Não: o número fica só na API | Só as mensagens | Baixo com autorização do cliente. Hoje parada pelo 131031 |
| **360dialog** | Sim, parceira | Sim, com coexistência | € 49/mês por número + mensagens | Igual ao da Meta. Exige conta sem restrição |
| **Z-API Omni** | Usa a API oficial | Não confirmado | R$ 99,99/mês por canal + mensagens | Igual ao da Meta |
| **Z-API (QR Code)** | Não | Sim, como aparelho conectado | R$ 99,99/mês | Alto |
| **Evolution API, Baileys, WAHA, WPPConnect** | Não, no modo QR Code | Sim, como aparelho conectado | Gratuitas, mais servidor | Alto |

"Alto" não é estatística: não há número público confiável. É a regra. O WhatsApp informa que usar aplicativos não oficiais viola os Termos e pode levar a banimento temporário ou permanente ([FAQ](https://faq.whatsapp.com/1217634902127718)). A Evolution API também aceita a API oficial, mas aí volta a depender da mesma conta na Meta.

**Preço das mensagens (Brasil).** Marketing, cerca de R$ 0,32 por mensagem entregue; utilidade, cerca de R$ 0,035. Os valores vêm de blogs do setor ([Yavendió](https://yavendio.com/br/blog/preco-api-whatsapp-brasil), [ConnectWeek](https://connectweek.com.br/artigo/custo-whatsapp-business-api-2026)), **não da tabela da Meta**: confirme em [preços](https://developers.facebook.com/docs/whatsapp/pricing). Com 100 leads por mês, seriam cerca de R$ 32 em mensagens.

### Coexistência: o que saber antes
- Precisa do **WhatsApp Business** (não o comum), versão 2.24.17 ou mais nova, e só é ativada por um parceiro da Meta ([documentação](https://developers.facebook.com/docs/whatsapp/embedded-signup/custom-flows/onboarding-business-app-users)).
- Mensagens digitadas no celular continuam gratuitas; as enviadas pela API são cobradas.
- Param de funcionar: listas de transmissão, mensagens temporárias e visualização única. Aparelhos conectados saem e precisam ser conectados de novo.
- A 360dialog orienta abrir o aplicativo ao menos a cada 13 dias e usar um número já ativo, de preferência há 30 dias ([guia](https://docs.360dialog.com/docs/resources/phone-numbers/coexistence)).
- A documentação da Meta não lista os países. Fornecedores dizem que o Brasil é atendido: confirme com o parceiro antes de pagar.

**Teste sem custo.** A 360dialog tem um [ambiente de testes](https://docs.360dialog.com/docs/get-started/sandbox) que não usa a conta da Meta de quem testa: só envia para o próprio número, até 25 mensagens, com templates prontos e sem envio de arquivos. Serve para validar formato e webhook.

## Como o CRM trata cada caso

O modo é escolhido em **Conexões → WhatsApp → Configurar** e pode ser trocado a qualquer momento.

| Situação | O que acontece |
|---|---|
| Mesmo cliente e empreendimento em 30 dias | Não envia de novo, mesmo com dois processos ao mesmo tempo |
| Limite ou instabilidade do provedor | Tenta de novo sozinho |
| Provedor não respondeu | Não reenvia. O aviso de entrega resolve depois; até lá, pede para conferir a conversa |
| WhatsApp da corretora desconectado | A mensagem espera na fila, por até 24 horas, e sai quando a conexão volta |
| Número sem WhatsApp | Registra a falha e avisa a corretora |
| Conta bloqueada (131031), token vencido, pagamento | Suspende a API, avisa a equipe e passa as mensagens para a corretora. Consulta a conta a cada 30 minutos, no mínimo, quando chega um lead, e volta sozinho |
| Template recusado ou pausado | Aquela mensagem vai para a corretora |
| Falha avisada depois do envio | Mesmo tratamento, pelo webhook |

**Novo provedor:** implemente `ProvedorWhatsapp` ([tipos.ts](../backend/src/whatsapp/provedores/tipos.ts)) e registre em [index.ts](../backend/src/whatsapp/provedores/index.ts). Fila, travas, histórico e painel não mudam.

**Demonstração sem a Meta**, com banco temporário e clientes fictícios: `npm run whatsapp:simular`, na pasta `backend`.

### Ainda não validado com serviço real
- WhatsApp por QR Code: o WhatsApp gerou o código de conexão de verdade, mas nenhum aparelho foi vinculado e nada foi enviado. Conexão, queda, volta e envio foram testados com um WhatsApp simulado.
- Envio pela Meta com este código: a conta está bloqueada.
- 360dialog: escrita pela documentação pública e testada com respostas simuladas.
- Aviso do Telegram com foto e botão: testado com respostas simuladas.
- Prévia do link com imagem dentro do WhatsApp: a página foi testada, a exibição no aplicativo não.
