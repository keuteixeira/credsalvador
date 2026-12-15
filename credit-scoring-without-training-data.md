# Como contornar a falta de dados de treino no score de preparo para o crédito de Salvador

Contexto: o caso de uso "Score Empreendedor" / "Bússola do Empreendedor" de Salvador não tem dados históricos de pagamento de empréstimos que sirvam. O Cred Salvador durou pouco demais para gerar inadimplências rotuladas suficientes para treinar um modelo preditivo. A ideia em estudo é uma calculadora de saúde de crédito, construída de forma não supervisionada, baseada em especialistas, para as solicitações da próxima coorte. Ao mesmo tempo, uma coleta de dados vai gerar os dados de treino das coortes futuras.

Esse é um problema bem conhecido em microfinanças. "Ainda não temos dados de inadimplência" é o ponto de partida normal de qualquer programa de crédito novo, e existe um roteiro padrão para isso.

## O movimento central: fazer a v1 como scorecard especialista, não como modelo treinado

O que estamos chamando de "não supervisionado" é o que a literatura de risco de crédito chama de **scorecard especialista** ou **scorecard por julgamento**. É a abordagem padrão das instituições de microfinanças antes de terem inadimplências suficientes para ajustar algo estatístico. Em vez de aprender os pesos com dados, os pesos vêm do conhecimento do domínio (a lógica de concessão do Crediamigo, a pesquisa do Sebrae sobre o que faz empresas fecharem, o julgamento de quem analisa). O scorecard é validado verificando se o *ranking* que ele gera bate com o que agentes de crédito experientes diriam informalmente. Na falta de dados, é exatamente assim que scorecards especialistas são "validados".

Duas coisas tornam isso rigoroso, e não improvisado:

1. **Use a metodologia de índices compostos para a conta da agregação**, não o feeling. O *Handbook on Constructing Composite Indicators* da OCDE é a referência padrão para transformar as 5 dimensões ponderadas do rascunho (Gestão do negócio, Organização financeira, Formalização, Conhecimento de negócio, Redes e parcerias) em um único score:
   - Normalize cada dimensão do mesmo jeito (min-max ou z-score; cuidado com outliers).
   - Escolha uma regra de agregação. A aditiva é compensatória: uma nota ótima em uma dimensão pode compensar uma nota ruim em outra. A geométrica penaliza mais as dimensões fracas. Ela é provavelmente melhor para risco de crédito, porque um negócio não deveria compensar totalmente a falta de controle financeiro com uma marca forte.
   - Faça uma análise de sensibilidade dos pesos (hoje 70/55/40/80/65). Verifique se o ranking se mantém estável se os pesos fossem, por exemplo, 60/60/50/70/60. Um ranking estável quando os pesos mudam é evidência de que os pesos não são arbitrários.
2. **A orientação de Basileia para "carteiras de baixa inadimplência"** (segmentos de banco com poucas inadimplências para estimar a PD estatisticamente) aprova de forma explícita o julgamento especialista com restrições, mais atualização bayesiana, como a abordagem correta no meio-tempo. Vale citar isso para a prefeitura e o BNB: mostra que é prática padrão de risco, não um atalho improvisado.

## A armadilha a evitar: o score ainda não pode decidir quem recebe o empréstimo

Esta parte se liga direto ao objetivo paralelo de coletar dados. Se o score decide quem recebe crédito, só vemos o resultado de quem o score aprovou. É a mesma falha de viés de seleção que contribuiu para o problema original do Cred Salvador. E fica impossível saber se o score *acertou* sobre as pessoas que ele rejeitou. Há duas soluções consagradas:

- **Champion/challenger ou shadow scoring**: rode a calculadora em todos os solicitantes, mas, na(s) primeira(s) coorte(s), libere o crédito com base no julgamento e nos critérios atuais (ou libere para todos dentro do orçamento). O score é registrado, mas não é usado para decidir. Isso gera pares de score e resultado em toda a faixa de scores, não só na parte de cima.
- **Reject inference** (se não houver dinheiro para o shadow scoring completo): se o crédito precisar mesmo ser racionado pelo score, libere de propósito para uma parcela aleatória dos scores baixos. Assim existe dado de resultado real para corrigir o modelo depois, em vez de só adivinhar o que teria acontecido com quem foi recusado.

Como o programa também tem o objetivo explícito de gerar dados para as próximas coortes, fazer shadow scoring de todos os solicitantes da coorte 1 é o desenho mais limpo. Ele gera direto o conjunto de treino rotulado que o documento do caso de uso já aponta como ausente.

## O que decidir agora, antes de fechar o formulário de inscrição

Defina **o rótulo de resultado e a janela desde o início**. Por exemplo: situação de pagamento em 12 e 24 meses (bate com as faixas de prazo que já aparecem nos dados do Cred Salvador: 9/18/24 meses). Some a isso um ou dois indicadores de comportamento mais cedo, que não exigem esperar anos por uma inadimplência completa: crescimento do faturamento em relação à base autodeclarada, mudança de "Não" para "Sim" nos controles financeiros, mudança na formalização. Com isso, as solicitações desta coorte viram o conjunto rotulado para o modelo de verdade da coorte 2. Isso fecha o ciclo que o documento do caso de uso já identifica como o maior bloqueio.

## Duas opções de enriquecimento, com menos prioridade

- **Score psicométrico (EFL / modelo de Harvard)**: um método validado, específico de microfinanças, exatamente para o caso "sem histórico de crédito". É um questionário curto que pontua traços de personalidade, integridade e atitude que se mostraram ligados ao pagamento. Já foi usado em mais de 30 instituições de microfinanças em mercados emergentes. O formulário de inscrição já coleta respostas abertas ("papel/importância no negócio", "sonho para o negócio") que se aproximam do psicométrico. Mas construir e validar um instrumento de verdade é um projeto à parte. Trate como ideia para a v2, não como algo a enxertar na v1.
- **Dados alternativos / não tradicionais** (telefonia, Open Finance, rastro de transações): relevantes principalmente pela integração com Open Finance que a Nexoos já propôs. São úteis para *verificar* o faturamento autodeclarado, e menos úteis como entrada do score por si só, numa população tão informal.

## Estudo de caso: score social/comunitário sem garantia (Social Lender, África Subsaariana)

A [Social Lender](https://solve.mit.edu/solutions/35710) é uma empresa listada no MIT Solve que atua na Nigéria e na África do Sul (com parcerias com o Sterling Bank e o Absa Barclays). Ela ataca o mesmo problema estrutural de Salvador: tomadores sem garantia formal nem histórico de crédito. Para isso, usa um "Social Reputation Score" montado a partir do rastro digital e de redes sociais do solicitante, entregue em ~10 minutos por web, SMS, USSD e API. Dois elementos são diretamente relevantes para o desenho de Salvador, independente das técnicas de ML usadas. Essas técnicas não foram validadas por nenhum estudo independente: a única evidência é uma taxa de inadimplência de 2% autodeclarada e depoimentos de parceiros. Então a técnica em si não deve ser adotada sem crítica.

- **Mecanismo de fiador social**: o solicitante pode melhorar o score se pessoas da comunidade derem uma garantia pessoal eletrônica. É uma versão digital da mesma lógica de aval solidário em grupo que explica a baixa inadimplência do Crediamigo. E encaixa bem nas redes de empreendedores que Salvador já tem (Rede Iaô, Empreenda Salvador: Trilha Preta, Expo Mulher). As notas do quadro branco já apontam o "engajamento com redes estratégicas" como possível sinal para o score. Um campo de fiador ou indicação custa pouco para incluir agora no formulário. E dá um segundo sinal, de fonte independente, além da autodeclaração.
- **Cuidado ao transferir**: a metodologia do "Social Reputation Score" depende de um rastro digital e de redes sociais que pode não existir, ou não ser confiável, no público-alvo de Salvador. Muitos solicitantes da Trilha Preta entrevistados têm pouca ferramenta digital, segundo o retorno dos testes de conceito citados acima. Trate isso como uma direção (indicação pela comunidade, não mineração de redes sociais), e não como uma técnica para importar inteira.

## Fontes

- [A Handbook for Developing Credit Scoring Systems in a Microfinance Context](https://www.findevgateway.org/sites/default/files/publications/files/mfg-en-toolkit-a-handbook-for-developing-credit-scoring-systems-in-a-microfinance-context-feb-2006_0.pdf)
- [Accion — Credit Scoring Risk Management Tool Guide](https://www.accion.org/wp-content/uploads/2024/01/Risk-Tool-3_Credit-Scoring_Jan-2024.pdf)
- [GiniMachine — Building Customer Scoring Models for Clients with No Credit History](https://ginimachine.com/blog/customer-scoring-without-a-credit-history/)
- [OECD Handbook on Constructing Composite Indicators](https://www.oecd.org/content/dam/oecd/en/publications/reports/2008/08/handbook-on-constructing-composite-indicators-methodology-and-user-guide_g1gh9301/9789264043466-en.pdf)
- [Validation of low-default portfolios in the Basel II Framework](https://www.bis.org/publ/bcbs_nl6.pdf)
- [Bayesian estimation of probabilities of default for low default portfolios](https://arxiv.org/pdf/1112.5550)
- [Reject Inference Methods for Credit Scoring/Lending](https://www.kdnuggets.com/2012/07/scorto-reject-inference-methods.html)
- [Champion/Challenger Experiments for Rolling Out Deployment](https://www.sparklinglogic.com/champion-challenger-for-rolling-out-deployments/)
- [World Bank — Psychometrics as a Tool to Improve Credit Information](https://documents1.worldbank.org/curated/en/999861565615232538/pdf/Psychometrics-as-a-Tool-to-Improve-Credit-Information.pdf)
- [FICO — A New Way to Score Credit Risk (Psychometric Assessments)](https://www.fico.com/blogs/new-way-score-credit-risk-psychometric-assessments)
- [IFC — Fintech Credit Innovation: Alternative Data and AI for Financial Inclusion](https://www.ifc.org/en/insights-reports/2026/cracking-the-credit-code-alternative-data-and-ai-for-financial-inclusion)
- [MIT Solve — Social Lender](https://solve.mit.edu/solutions/35710)
