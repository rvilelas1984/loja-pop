# Club replicável para outras academias: mapa e plano

Levantamento feito no código em 25/12/2026. A divisão entre Básico e adicionais é uma **proposta**, a ser confirmada.

## 1. Resumo

- O Club Pop já tem um produto completo de retenção, mas foi escrito para uma academia só: duas unidades fixas (`bike` e `gym`), endereços fixos e marca escrita dentro das telas.
- Recomendação: **uma instalação isolada por cliente, com o mesmo código para todos**. Cada academia tem banco, credenciais, arquivos e domínio próprios. O que muda é só a configuração.
- Primeiro cliente ideal: academia com **uma unidade** e EVO, no plano Básico.

## 2. Mapa de módulos

### Básico (proposta)

Depende só da EVO. Não exige WhatsApp, pagamento nem equipamento.

| Módulo | O que entrega | Telas |
| --- | --- | --- |
| App do aluno | Entrada, início, perfil, tutoriais, privacidade, relato de problema | `index`, `perfil`, `tutoriais`, `privacidade`, `relatar-problema` |
| Evolução e conquistas | Presenças, estrelas, medalhas e troféus | `meu-hall-conquistas`, `admin-central-conquistas` |
| Missões | Desafios por presença, com prêmio | `missoes`, `admin-missoes` |
| Benefícios e promoções | Vantagens e campanhas para o aluno | `beneficios`, `promocoes`, `promocao`, `admin-beneficios`, `admin-promocoes` |
| Resgates | Recepção confirma a entrega do prêmio | `admin-resgates` |
| Alunos | Lista, ficha e segmentos | `admin-alunos-evo`, `admin-central-aluno`, `admin-gestao-alunos`, `admin-relatos-alunos`, `admin-tutoriais` |
| Faltas (lista) | Quem está sumindo; o contato é manual | `admin-faltas` |
| Base administrativa | Painel, usuários, configurações, imagens, eventos, sincronização EVO | `admin`, `admin-login`, `admin-configuracoes`, `admin-biblioteca-imagens`, `admin-atividades`, `admin-sincronizacoes`, `admin-sync`, `admin-presencas-sync`, `admin-sessoes-evo`, `admin-requisicoes`, `admin-importacoes` |

### Adicionais (proposta)

| Módulo | O que entrega | Exige do cliente | Telas |
| --- | --- | --- | --- |
| Retenção automática | Jornada de novos alunos, faltas, ex-alunos e avisos por WhatsApp | Conta ChatPro | `admin-novos-alunos`, `admin-novos-alunos-avancado`, `admin-ex-alunos`, `admin-automacao`, `whatsapp-teste`, envio em `admin-faltas` |
| Loja e moedas | Produtos, serviços, Pix, vouchers e moeda própria | Mercado Pago | `loja`, `minhas-compras`, `meus-vouchers`, `admin-loja`, `admin-servicos`, `admin-moedas`, `admin-vouchers`, `admin-transacoes` |
| Sorteios | Números da sorte, sorteios e roleta | Regras da promoção | `meus-numeros`, `admin-sorteios`, `admin-numeros-sorte`, `admin-roleta-pop`, `roleta-pop-preview` |
| Aulas e check-in | Tela da recepção, mapa, reserva de lugar e agenda sob demanda | Mapa da sala | `tela-checkin`, `mapa-aula`, `reservar-bike`, `agenda-sob-demanda`, `admin-agenda-sob-demanda` |
| Captação | Aula experimental, página de entrada e links úteis | Serviços criados na EVO | `aula-experimental/`, `landing`, `landing-v3`, `admin-landing`, `admin-landing-v3`, `admin-landing-rebuild`, `landing-rebuild-preview`, `admin-links-uteis` |
| Parceiros | Portal do parceiro e uso de benefícios | Parceiros cadastrados | `parceiro` |
| TV | Programação das TVs | TV com navegador | `admin-tv-pop` |
| Música | Votação de músicas e playlists | Nada | `pop-music`, `admin-playlists` |
| Fit | Peso, evolução e artes para stories | Consentimento do aluno (dado de saúde) | `pop-fit`, `pop-fit-evolucao-v4`, `pop-fit-stories` |
| Equipe e operação | Professores, tarefas e manutenção | Nada | `admin-professores`, `visao-professores`, `admin-tarefas`, `admin-manutencao-equipamentos` |
| Vendas e agregadores | Painel de vendas, Wellhub e TotalPass | Relatórios dos agregadores | `admin-vendas`, `admin-vendas-agregadores` |
| Treino livre na bike | Bike Pop Free | Bikes com sensor | `bike-pop-free`, `bike-pop-meu-desempenho`, `admin-bike-pop-free`, `admin-bike-pop-free-treinos` |
| Live | Telão, ranking, jogos | Sensores, tablet e TV; instalação presencial. Deixar para depois | `pop-live`, `pop-live-aluno`, `admin-dispositivos-pop-live`, `admin-pop-live-ranking`; repositório `bike-pop-live` |

### Fica fora do produto

Uso interno, campanhas antigas, testes e protótipos: `financeiro`, `financeiro-anterior`, `controle-gastos`, `inauguracao`, `sorteio-iphone17`, `admin-sorteio-iphone`, `laboratorio-reserva-evo`, `evo-webview-teste`, `diagnostico-presencas`, `admin-testes-gerais`, `admin-evo-central-prototipo`, `prototipo-agenda-sob-demanda`, `prototipo-reserva-bike`, `prototipos/`.

## 3. O que impede replicar hoje

| Ponto | Situação no código | Ação |
| --- | --- | --- |
| Banco | Cerca de 70 tabelas usadas (entre elas `members` e `pop_live_sessions`) não têm criação versionada no repositório | Exportar só a estrutura de produção e gerar um banco vazio reproduzível |
| Endereços | URL da Vercel e do Worker fixas no Worker, nas funções e no `vercel.json`; o Worker valida o admin chamando a URL do Club Pop | Ler de configuração |
| Unidades | `bike` e `gym` fixos em centenas de comparações; a EVO só aceita as duas | Começar com uma unidade; depois, lista configurável |
| Marca | "Club Pop" aparece 1.438 vezes em 203 arquivos (inclui testes e nomes internos) | Trocar só o que o usuário vê por configuração |
| Cores | Escritas direto nas telas | Variáveis de tema. Já existe um começo: `unit_ui_config` guarda cor, logo e ícone por unidade |
| Módulos | Menu fixo em `admin-common.js`; as tarefas automáticas rodam todas, todo minuto | Liga/desliga por módulo, valendo no menu, na API **e** nas rotinas |
| Conteúdo | `api/content.js` e `api/redemption.js` ainda têm caminhos que gravam no GitHub do Club Pop | Tirar da versão comercial |
| EVO com filiais | A configuração guarda só DNS e token; o código da filial da Bike Pop está fixo no programa | Validar com a EVO do primeiro cliente |

## 4. Arquitetura recomendada

- **Um Worker, um banco D1 e um espaço de arquivos por cliente.** As cerca de 1.500 referências ao banco no código continuam funcionando, e um erro de consulta não mostra aluno de uma academia para outra. Colocar todos no mesmo banco exigiria revisar cada consulta.
- **Um código só.** Atualização publicada em sequência: Club Pop, cliente piloto, demais.
- **Telas e API no mesmo Worker**, sem um projeto Vercel por cliente. Precisa de um teste técnico: hoje as funções de `api/` rodam na Vercel. O Club Pop continua como está até a versão nova ser aprovada.
- **Painel central nosso**, separado, com clientes, plano, módulos, versão, saúde da EVO e consumo.

Limites do Cloudflare no plano pago (documentação consultada em 25/12/2026): 500 Workers, 1.000 agendamentos e 100 mil bancos incluídos por conta. As **leituras do D1 são somadas entre todos os clientes**: 25 bilhões por mês incluídos, depois US$ 0,001 por milhão. Cada cliente precisa de medição e alerta de consumo.

## 5. Tela de implantação

Passo a passo numerado; cada etapa só libera a próxima quando está certa.

1. **Academia**: nome, responsável, nome do Club, endereço desejado.
2. **Marca**: logo e cores, com prévia do app do aluno na hora.
3. **EVO**: DNS e token, com botão "Testar conexão" que mostra o nome da academia e a quantidade de alunos.
4. **Plano**: Básico e adicionais. Cada adicional mostra o que ainda falta configurar.
5. **Equipe**: primeiro administrador, por convite.
6. **Publicar**: cria banco, arquivos e endereço, e inicia a primeira sincronização.
7. **Conferência**: entrada de um aluno de teste, presença, missão de exemplo e link/QR para divulgar.

O que é rápido e o que não é:

- Endereço nosso (`academia.nossodominio`): disponível na publicação.
- Domínio do cliente (`club.academia.com.br`): depende de ele criar um registro CNAME. O sistema já funciona no endereço nosso enquanto isso. Usar subdomínio; o domínio raiz exige plano Enterprise do Cloudflare.
- Primeira importação da EVO: roda em segundo plano; a duração depende do tamanho da base.

## 6. Ordem de trabalho

| Etapa | Resultado para conferir |
| --- | --- |
| 1. Fundação | Banco vazio criado do zero e uma segunda academia fictícia funcionando, sem nada do Club Pop aparecendo |
| 2. Marca e módulos | Trocar nome, logo, cores e módulos por configuração |
| 3. Implantação | Tela da seção 5 criando um cliente de ponta a ponta |
| 4. Piloto | Uma academia real, uma unidade, plano Básico |
| 5. Venda | Painel central, cobrança, contrato e adicionais |

## 7. Decisões e pendências

1. Confirmar o que entra no Básico.
2. Nome comercial da plataforma e domínio dos endereços provisórios. Não deveria levar a marca Club Pop, porque a academia cliente verá esse endereço.
3. Verificar com a EVO/W12 as condições para usar a API de clientes em um produto comercial.
4. LGPD: contrato definindo a academia como responsável pelos dados e nós como operadores; política de privacidade por cliente. Validar com advogado.
5. Medir o consumo atual de D1 do Club Pop, para estimar o custo por cliente. O acesso usado neste levantamento não permitiu ler essa métrica.
