# Score Empreendedor

Formulário web para o pedido de microcrédito do CredSalvador, mais a visão do analista sobre cada pedido.
O protótipo de solicitação do CredSalvador (canvas de Design "CredSalvador – Protótipo de solicitação")
é a referência para perguntas, fluxo e visual: uma tela de boas-vindas, três seções (A Sobre você,
B Seu negócio, C Como seu negócio funciona; `frontend/src/scoring/intake.js`), uma tela de revisão
e uma confirmação. As mudanças combinadas na revisão de "CredSalvador: análises e propostas"
(dez. 2026) já estão feitas: categorias de itens e complemento com recursos próprios, perguntas de
impacto estruturadas, extrato obrigatório em vários formatos, uma tabela de preços com a margem
calculada, a revisão em tabelas e uma página de erro de verdade.

Depois que um pedido é enviado, o backend o analisa em segundo plano e o analista vê o
resultado em `/?analista`:

- **CNPJ** (dados públicos da Receita via BrasilAPI / minhareceita.org, com cache): idade, situação, CNAE.
  O formulário já usa esses dados para mostrar o negócio ao solicitante. O modelo local
  reescreve as atividades registradas em palavras simples (`server/src/analysis/business.ts`), e
  isso pré-preenche a descrição.
- **Entradas e saídas**: assim que um extrato é lido, o solicitante vê "O que vimos no seu
  extrato": média de entradas/saídas por mês, como as entradas mudaram e um gráfico por mês ou semana
  (`server/src/analysis/flows.ts`, `FlowsChart.jsx`). A análise guarda a mesma série, então o
  analista vê o mesmo que o solicitante viu.
- **Extrato**: OFX, CSV/TXT, XLSX/XLS/ODS, QIF, PDF (texto, inclusive protegido por senha) e
  JSON do Open Finance Brasil. Vários arquivos são juntados sem duplicatas
  (`server/src/statements/`). As linhas são classificadas primeiro por regras, depois por um **LLM local** (Ollama,
  `gemma4:12b-mlx` por padrão), que também escreve um resumo curto. Todos os números vêm do
  código (`server/src/analysis/stats.ts`); o modelo nunca calcula nada.
- **Presença online** (`server/src/social.ts`, actors da Apify como no projeto Sentinel): o
  perfil público do Instagram do negócio (seguidores, posts nas últimas 4 semanas, engajamento) para o D2,
  mostrado ao solicitante abaixo do link que ele digita; e o lugar no Google Maps de uma "loja física"
  (nota, avaliações, fechada ou não) como evidência de D1 para o analista. Cache de uma semana. Precisa de
  `APIFY_TOKEN` em `score-empreendedor/.env` (ignorado pelo git; `make demo` carrega o arquivo). Sem ele, o D2
  fica para o analista.
- **Score**: a planilha de fatores atualizada da equipe ("2026112 matriz_maturidade_semdec_atualizada", aba
  "Roteiro de perguntas"), de 0 a 5 por fator, configurada em `server/src/score/config.ts`.
  - B1 é a idade do CNPJ, a partir de 6 meses. B2 é o solicitante confirmando a atividade. B3 é a
    situação cadastral.
  - C1 é ter conta PJ (5) ou não (1); isso não encerra mais o pedido. C2 é a média de entradas
    comparada com a parcela. C3 é como o preço é definido, e depois a margem. C5 são as categorias
    de itens. C6 é a finalidade do investimento.
  - D1 é quantos canais de venda digitais o negócio tem. D2 é o Instagram: seguidores, com
    pelo menos um post por semana (resposta da equipe de 3 de dez.), lido automaticamente; o analista pode corrigir.
  - A seção A nunca entra no score. Dado que falta é neutro. Não há faixas de crédito.
  - Nada disso precisa do modelo, então o solicitante vê um **score preliminar por área** na
    tela de confirmação, com o D2 "em análise". O analista vê o detalhamento completo, corrige qualquer
    fator com uma justificativa e reclassifica linhas do extrato. Gastos pessoais encontrados no extrato
    aparecem só como informação.

Versões anteriores percorriam os 23 fatores da matriz de maturidade da SEMDEC. Isso foi removido
depois; o histórico do git de projectsbyif/cda_5 ainda tem essa versão.

## Como rodar

Todos os comandos rodam a partir da raiz do repositório.

```
make demo                 # demo no notebook: cria 3 pedidos fictícios e depois sobe o app
make score-empreendedor   # backend :8010, frontend :5174
make test                 # testes do frontend e do server deste app (sem Python)
```

Só na primeira vez: `cd score-empreendedor/server && npm ci` e `cd ../frontend && npm install`
(o Makefile faz os dois quando falta `node_modules`). Node 24 (`server/.nvmrc`); não precisa de Python.

`golden/` guarda um retrato congelado das saídas do antigo backend em Python. É a referência com que os testes
em Node comparam. Veja `golden/README.md`.

`server/` é o backend: TypeScript executado direto pelo Node 24 (sem etapa de build), `npm start`. Ele substituiu o
backend em Python (Python, pandas, pdfplumber), que saiu do código. Esse backend está no repositório original:
clone projectsbyif/cda_5 e rode `git show 5b3204e:salvador/score-empreendedor/backend` (ou faça checkout de
`projectsbyif/cda_5@5b3204e`). Os comentários `port of backend/...` em `server/src/` apontam para esses arquivos.
O server tem os parsers de extrato (`src/statements/`: leitura de números e datas, CSV/xlsx/xls/ods, OFX, QIF,
Open Finance, PDF, junção/cobertura), a análise (`src/analysis/`: classificação, estatísticas, fluxos, descrição do negócio,
resumo) com o cliente de LLM (`src/llm.ts`, Vercel AI SDK; `LLM_PROVIDER`, padrão `ollama`; a única factory
ali é onde entra outro provedor), o score (`src/score/`), as consultas de CNPJ e Instagram/Maps
(`src/cnpj.ts`, `src/social.ts`, com os fixtures da demo em `src/demo/`, usando o `fetch` do próprio Node) e a API.
As somas mensais e semanais usam nodejs-polars (binário nativo; pré-compilado para macOS e Linux glibc/musl).
`cd server && npm test` roda o vitest, que confere cada fixture de `golden/` no escopo contra a saída salva do Python,
mais os casos de teste portados; `npm run typecheck` roda `tsc --noEmit`. Valores em dinheiro
usam decimal.js, planilhas usam SheetJS (instalado pelo tarball do CDN deles: o `xlsx` do npm parou na 0.18.5),
e CSV é um leitor pequeno que imita o `csv.reader` do Python (o csv-parse se comporta diferente com aspas malformadas).
OFX e QIF são ports feitos à mão: o `ofx-data-extractor` reescreve valores e dá erro nos arquivos malformados
que os bancos brasileiros mandam, então `src/statements/ofx.ts` imita o que o ofxparse e o BeautifulSoup do Python faziam.
As referências de caracteres nomeadas vêm de `src/statements/html5-entities.json` (o `html.entities` do Python).

**Valores esperados congelados.** Estes arquivos JSON foram gerados rodando o backend em Python e agora estão
commitados como as respostas esperadas; nada os regenera: `golden/` (retratos de leitura e análise), `server/tests/ofx-qif-python.json`
(entradas de borda de OFX/QIF), `server/tests/fixtures/score-cnpj-social.json` (score e consultas, com HTTP simulado),
`server/tests/fixtures/analysis-edge.json`, `server/tests/pdf-python.json` (os PDFs fictícios em
`server/tests/fixtures/pdf/`) e `server/src/statements/html5-entities.json`. Os scripts Python que os geraram
foram apagados. Para regenerar um deles, clone projectsbyif/cda_5 e faça checkout de `5b3204e` (o último commit com o
backend em Python), onde os arquivos ficam em `salvador/score-empreendedor/`. Rode o script `.py` que gerou o JSON
(em `server/tests/`, `server/tests/fixtures/` ou `server/scripts/` dentro dessa pasta), copie o JSON
de volta e explique a mudança. Se uma mudança no Node faz um teste falhar, o que deve ser corrigido é o código Node, a menos
que você mostre que a resposta do Python era um bug.

O PDF (`src/statements/pdf.ts`) é lido com o LiteParse (`@llamaindex/liteparse`, Apache-2.0, versão fixa; PDFium
por baixo, pré-compilado para macOS e Linux glibc/musl; OCR desligado), que fornece os itens de texto, suas posições e os
gráficos vetoriais. O Python usava pdfplumber, então o localizador de tabelas (só linhas e retângulos de régua, sem adivinhar pelo
alinhamento do texto) e o texto da página (linhas por posição vertical) foram portados do pdfplumber sobre esses itens. O layout
de tabela e texto do próprio LiteParse não é usado, porque ele colocava células no lugar errado em linhas quebradas e reordenava
linhas em algumas páginas.
`parseStatement(data, name, { passwords, llm })` recebe as senhas candidatas do PDF (o `uploadPasswords` da API).
Cada uma é tentada como veio, só com os dígitos e com os primeiros 4, 5 e 6 dígitos.

**Teste com extratos reais** (ainda não rodado: nenhum extrato real foi fornecido). Ele compara o LiteParse com o
pdfplumber célula por célula, então precisa do backend em Python, e saiu do código junto com ele. Para rodar, clone
projectsbyif/cda_5 e faça checkout de `5b3204e`, o último commit que tem os dois. Os arquivos ficam em
`salvador/score-empreendedor/`:

```
git clone https://github.com/projectsbyif/cda_5.git ../cda5-trial && git -C ../cda5-trial checkout 5b3204e
cd ../cda5-trial/salvador/score-empreendedor/server && npm ci
node scripts/pdf-trial.ts /path/to/statements --passwords 12345678909,12345678000190   # também precisa do ambiente Python desse commit (veja o README dele), para o lado do pdfplumber
```

Coloque extratos anonimizados de cada banco numa pasta fora do repositório (nunca faça commit deles; o script recusa uma
pasta dentro dele), com nomes `<banco>-<qualquer-coisa>.pdf`. Ele mostra, célula por célula, onde tabelas, linhas,
células, transações, saldos, banco, período e método diferem, agrupado por banco. Só contagens e posições aparecem;
adicione `--show` para ver os valores diferentes (não cole esses valores em lugar nenhum). As senhas podem vir de `PDF_TRIAL_PASSWORDS=a,b` em vez da flag, o que as mantém fora do `ps`. Código de saída 1 significa que algum arquivo difere.
O que observar em extratos reais são as diferenças de célula (bruta e normalizada): o port coloca um item de texto inteiro na célula
que contém o centro dele, enquanto o pdfplumber distribui cada caractere. Então um item que atravessa a borda de uma coluna é onde eles divergem.
As correções que o teste encontrar vão numa branch normal a partir da `main` deste repositório (o clone tem o `pdf.ts` antigo); o teste só precisa
do lado Python daquele commit. Cada PDF é lido num worker do LiteParse que pode ser encerrado, com prazo (`PDF_PARSE_TIMEOUT_MS`,
padrão 30000). Assim, um arquivo malicioso que trava ou derruba o PDFium dá `unreadable` em vez de derrubar o servidor.

`node src/server.ts` (em `server/`; `npm start`) é o ponto de entrada de produção: Fastify servindo
`frontend/dist` e a API em `/api`, atrás da mesma autenticação básica, com as mesmas variáveis de ambiente
(`PORT`, padrão 8010 aqui; `DB_PATH`, `FRONTEND_DIST`, `UPLOADS_DIR`, `APP_USERNAME`, `APP_PASSWORD`,
`ADMIN_PASSWORD`, `RETENTION_HOURS`). O banco é better-sqlite3 sobre o mesmo schema (um
`score_empreendedor.db` criado pelo backend Python abre do jeito que está), `src/storage.ts` é o armazenamento de arquivos e
`src/retention.ts` é a limpeza. `src/api/` tem as rotas: envios e as listas do analista, uploads,
consultas de CNPJ e Instagram, detalhe do pedido, correções e reclassificação (`src/api/compat.ts` é o que deixa os erros
e as respostas 404/405 no formato da antiga API em Python, e os corpos 422 no formato do pydantic). `src/analysis/job.ts` é a análise
em segundo plano (uma tarefa assíncrona iniciada depois da resposta, acompanhada para que o servidor e os testes possam esperar por ela).
`tests/api-golden.test.ts` passa os três pedidos da demo pela API e compara a análise salva com
`golden/analysis/` (as respostas deles estão em `src/demo/answers.json`, que o seed da demo também usa). Os uploads de extrato passam os dígitos do CNPJ/CPF para o parser de PDF como senhas candidatas.

### A demo no notebook

1. `ollama serve` com o modelo baixado (`ollama pull gemma4:12b-mlx`). Sem ele a análise
   roda mesmo assim, só com regras e palavras-chave, e a visão do analista avisa isso.
2. `make demo`. Ele cria três pedidos fictícios (`server/src/demo/seed.ts`, uns dois
   minutos com o modelo) e sobe o app. O seed passa pela API (upload, envio, análise) com os
   extratos commitados em `golden/fixtures/` (sem gerador de PDF). Eles cobrem set.–nov. de 2026, e o seed fixa
   "hoje" em 2026-12-02, seja qual for a data real (`DEMO_TODAY=YYYY-MM-DD` muda isso, por exemplo
   `DEMO_TODAY=2027-01-05 make demo` quando extratos mais novos forem commitados). Os CNPJs fictícios vêm de
   `server/src/demo/cnpj_fixtures.json` (`CNPJ_FIXTURES=1`); qualquer outro CNPJ, um real, é consultado
   nos dados da Receita normalmente. Arquivos de extrato reais também funcionam.
   - Maria (marmitas): três arquivos OFX mensais, finanças organizadas.
   - Joana (costura): um JSON de Open Finance, muitas despesas pessoais pagas pela conta PJ (C1 = 0).
   - Carla (acarajé): um PDF protegido por senha, vendas irregulares.
3. Formulário em http://localhost:5174. Use o CNPJ `48.192.736/0001-35` (Maria) e envie arquivos de
   `golden/fixtures/` (um CSV estilo Nubank, um CSV com `;`, um OFX, um JSON de Open Finance e um PDF
   com senha `48192`, que o servidor descobre sozinho a partir do CNPJ).
   `47.281.635/0001-78` é um CNPJ INAPTO, para mostrar o bloqueio.
4. Visão do analista em http://localhost:5174/?analista. Entre como `admin`, senha `dev` (ou `$APP_PASSWORD`): o servidor
   de desenvolvimento e a demo usam uma senha só para os dois papéis.

Configurações (ambiente): `OLLAMA_URL` (padrão `http://localhost:11434`), `LLM_MODEL`,
`LLM_DISABLED=1` (só regras), `CNPJ_FIXTURES=1` (CNPJs fictícios primeiro, depois a consulta real),
`CNPJ_OFFLINE=1` (só CNPJs fictícios, sem rede; testes e seed), `UPLOADS_DIR` (padrão `data/uploads/`),
`RETENTION_HOURS` (apaga pedidos e arquivos mais antigos que isso; sem valor no notebook, então nada é
apagado; `48` no deploy de teste, veja [Promessas de privacidade](#promessas-de-privacidade-do-teste-só-para-convidados)).
`RUN_OLLAMA_TESTS=1` ativaria os testes marcados com `ollama` (nenhum ainda; a suíte simula o modelo).

## Imagem do container

O [`Dockerfile`](Dockerfile) faz o build do frontend e roda `node server/src/server.ts` em `node:24-slim` (Debian, porque
os binários nativos de better-sqlite3, nodejs-polars e LiteParse são glibc; uid 1000, `TZ=America/Bahia`, porta
`$PORT`=8080, SQLite e uploads em `/app/data`). Ele serve a
página em `/`, a API em `/api` e `/healthz`, tudo atrás de autenticação HTTP básica. Um deploy de teste
roda no Google Cloud Run em São Paulo (`southamerica-east1`). As notas de deploy ficaram no repositório
original, projectsbyif/cda_5, em `gcp-deploy/salvador.md` (e descrevem o antigo backend em Python). Ele precisa de `--no-cpu-throttling`, porque
a análise roda em segundo plano depois da resposta, e lá o `/healthz` responde 404
(o front end do Google reserva essa rota). A configuração anterior no Cloudflare Containers foi desativada; a
config dela está guardada localmente, fora do repositório.

```bash
APP_PASSWORD=algo make docker-run   # testa a imagem em :8010 (usuário "salvador")
```

- O nome de usuário é `salvador` (`APP_USERNAME`).
- **Fecha por padrão:** sem `APP_PASSWORD`, toda página responde 503. O formulário coleta dados
  pessoais (CPF, raça/cor, benefícios), então nunca fica aberto.
- **Solicitantes só podem enviar.** O `APP_PASSWORD` é compartilhado com os solicitantes, então ele abre a página,
  `POST /api/submissions`, a consulta de CNPJ e os uploads do próprio rascunho (`isApplicantRoute` em
  `server/src/server.ts`). Ler pedidos, arquivos e análises (`/?analista`) e registrar
  resultados exige o usuário `admin` com `ADMIN_PASSWORD`.
  Sem ele, essas rotas respondem 403 para todo mundo, que é o padrão na demo.
- **Sem modelo local no container.** A imagem não tem Ollama, então uma análise em deploy é
  só por regras, a menos que `OLLAMA_URL` aponte para um. O LLM roda na demo do notebook.
- **Os envios ficam no disco do container.** O Cloud Run apaga o disco quando o container para,
  e com `RETENTION_HOURS=48` eles são apagados em até 48 horas de qualquer jeito. Isso serve para o
  teste; o uso real precisa antes de armazenamento persistente e de uma revisão de LGPD.

## Promessas de privacidade do teste só para convidados

A tela de boas-vindas mostra um aviso de privacidade da LGPD
([`frontend/src/components/PrivacyNotice.jsx`](frontend/src/components/PrivacyNotice.jsx), versão
`teste-2026-12-c`), e o solicitante precisa marcar duas caixas antes de começar: consentimento para participar
(incluindo um consentimento específico para raça/cor, LGPD art. 11, I) e o compromisso de usar só dados
fictícios. O aviso é um rascunho para a equipe jurídica da Prefeitura/SEMDEC validar antes do teste.

Toda promessa depende do deploy. Então, **se uma configuração abaixo mudar, o aviso muda no
mesmo PR** (e a string de versão junto):

| O aviso promete | O que mantém isso verdadeiro |
| --- | --- |
| Controlador: Prefeitura de Salvador / SEMDEC, com um encarregado (DPO) nomeado; a Projects by IF opera a plataforma | Só o texto do aviso |
| Só dados fictícios; nenhuma decisão de crédito é tomada; nada vai para a instituição de crédito | Texto do aviso e a segunda caixa de consentimento; o app não verifica se os dados são fictícios |
| Os dados ficam em servidores do Google Cloud em São Paulo | Cloud Run, Artifact Registry e secrets em `southamerica-east1` (notas de deploy no repositório original, projectsbyif/cda_5, em `gcp-deploy/salvador.md`) |
| Nenhuma consulta externa automática: sem consulta de CNPJ na Receita Federal, sem IA lendo extratos, sem Instagram nem Google Maps | `CNPJ_OFFLINE=1` (só `server/src/demo/cnpj_fixtures.json`), `LLM_DISABLED=1`, sem `APIFY_TOKEN` |
| Só a equipe do teste (SEMDEC e Projects by IF) vê os dados, com senha | `APP_PASSWORD` só deixa solicitantes enviarem; ler exige `admin` + `ADMIN_PASSWORD` (veja acima) |
| Tudo é apagado no máximo 48 horas depois do envio, ou antes se o serviço parar; sem cópias | `RETENTION_HOURS=48`: [`server/src/retention.ts`](server/src/retention.ts) roda na inicialização e a cada 2 horas, apagando o que tem mais de 46 horas (pedidos, análises, correções, arquivos, arquivos de rascunhos não enviados, caches de CNPJ/Instagram; o cache de rótulos do LLM a cada execução). O disco do container é apagado quando ele para |
| O Google guarda logs técnicos de acesso (IP, horário, sem respostas) por até 30 dias | Retenção padrão do Cloud Logging |
| Direitos dos art. 18 e art. 20 (explicação do score) pelo encarregado (DPO) | Tratado por pessoas, não pelo app |

**Lacunas conhecidas, para corrigir antes de o teste receber solicitantes** (PR separado):
- O consentimento não é guardado: as caixas só liberam o formulário, e a linha do pedido não tem registro do
  consentimento, do horário nem da versão do aviso. Então a Prefeitura não conseguiria provar o consentimento.
- Arquivos enviados num rascunho são apagados 48 horas depois do *envio do pedido*, não do upload. Então um arquivo
  enviado muito antes do pedido pode durar mais de 48 horas.
- Uma limpeza rodando enquanto alguém envia pode apagar um arquivo para o qual o novo pedido aponta.
- `RETENTION_HOURS=0` desliga a exclusão sem avisar, e um valor de 2 ou menos impede o servidor
  de iniciar.
- Um arquivo salvo cuja linha no banco depois falhou nunca é apagado.

## Stack

React 18 + Vite + Tailwind CSS + primitivos do Radix UI (RadioGroup, Progress), um ferramental leve, mais um backend
em Node (Fastify + `better-sqlite3`, em `server/`): `src/db/database.ts` com schema + conexão,
`src/db/models.ts` com funções de consulta simples, `src/api/` com as rotas.

## Notas de arquitetura

- **Responsivo, só tema claro, sem biblioteca de widgets.** Uma coluna no celular, com a barra de ações
  fixa embaixo; a partir do breakpoint `sm` do Tailwind o layout se alarga, campos curtos ficam em pares
  e listas curtas de opções usam duas colunas. A data de nascimento é
  uma caixa digitada `DD/MM/AAAA` mais um botão de calendário que abre o seletor de data nativo do celular
  (sem biblioteca de datas). Valores em R$ são preenchidos da direita, como nos apps de banco brasileiros
  (`maskBRLCents`, `Intl.NumberFormat("pt-BR")`). Tokens, widgets e regras de layout:
  [`frontend/DESIGN_SYSTEM.md`](frontend/DESIGN_SYSTEM.md); galeria ao vivo em `/?design`.

- **`src/scoring/`** não tem nenhum import de React/DOM/navegador. É um módulo puro e portável (os campos,
  máscaras e validação do formulário), para poder ser reaproveitado sem mudanças num futuro app mobile. A
  pasta manteve o nome antigo; ela não calcula mais score.
- Os campos são declarados por seção em `intake.js` (`showIf`, `validate`, `format`, `mask`,
  `optional`, tipos lista/total/aviso); `fields.js` tem as regras compartilhadas de visibilidade, completude e
  exibição usadas pelo questionário, pela tela de revisão e pelo envio.
- **Envio**: a tela de revisão faz post de `{ answers, draft_id }` (só os campos que o solicitante
  consegue ver no momento) para `POST /submissions`. Só um pedido salvo mostra "Obrigado"; uma falha
  mostra "Não conseguimos enviar" com "Tentar de novo", mantendo todas as respostas e arquivos.
- **Arquivos**: enviados assim que são escolhidos (`POST /uploads`, com um id de rascunho que o navegador
  cria), guardados por `server/src/storage.ts` (`LocalFileStore` em `data/uploads/`, ignorado pelo git;
  nomes aleatórios, lista de extensões permitidas, limite de 15 MB) e ligados ao pedido no envio.
  Os extratos são lidos na hora do upload e o que foi lido fica em `uploads.parse_json`. Assim a
  senha de um PDF é usada uma vez e nunca é guardada.
- **Análise** (`server/src/analysis/job.ts`): uma tarefa em segundo plano por pedido: CNPJ → junção +
  cobertura → classificação (`classify.ts`) → estatísticas (`stats.ts`) → score (`server/src/score/`) →
  resumo (`summary.ts`), guardado em `analyses`. As correções do analista ficam em
  `factor_overrides` / `transaction_overrides` e são reaplicadas a cada recálculo.
- A tabela `requests` reserva as colunas (nulas) `outcome_12mo_status` / `outcome_24mo_status`
  e um endpoint `POST /submissions/{id}/outcome` para um futuro processo de acompanhamento que registre
  os resultados reais de pagamento.
- Cada requisição abre sua própria conexão com o banco e a fecha depois (`withDb`), e a inicialização do schema
  roda uma vez por caminho de banco, não a cada requisição.

## Decisões em aberto (precisam de uma decisão de especialista no domínio / das partes interessadas, não só de um padrão de engenharia)

0. **A confirmar com a equipe** (já enviado a eles; nossas propostas estão em uso e marcadas como PROPOSTA em
   `server/src/score/config.ts`):
   - C2: a planilha compara as entradas com "o empréstimo" no nível 1, mas com "o empréstimo ÷ 12" no
     nível 5. Nós comparamos tudo com a parcela (empréstimo ÷ 12, margem de 15%). Com empréstimos de até
     R$ 5.000, a parcela é no máximo ≈ R$ 417, então a maioria dos solicitantes com alguma movimentação tira 5.
   - D1: a pontuação por número de canais digitais (0 → 1, 1 → 3, 2 → 4, 3+ → 5) é proposta nossa.
   - D2: o que conta como "1 post por semana" (usamos 4+ posts nos últimos 28 dias) e o que acontece
     abaixo disso (caímos um nível) são propostas nossas; a equipe acha a escala frágil.
   - C1 = Não: sem conta PJ, o extrato é opcional (qualquer conta que a pessoa usa para
     o negócio); o C2 vem dele, sinalizado, ou fica neutro sem extrato.
   - Prazo, taxa e carência do empréstimo não estão definidos em lugar nenhum; o C2 supõe 12 parcelas
     sem juros.
   - Pesos: todos os fatores pesam igual.
1. **LGPD para uso real**: o teste só para convidados tem um rascunho de aviso de privacidade, dados fictícios e
   exclusão em 48 horas ([Promessas de privacidade](#promessas-de-privacidade-do-teste-só-para-convidados)), aguardando
   validação jurídica. Os extratos e análises de solicitantes reais são dados financeiros pessoais:
   prazo de retenção, quem pode ver e registros de consentimento precisam de uma decisão antes do uso real.
2. **Hospedagem/deploy**: só existe um deploy de teste (Cloud Run, São Paulo); o uso real precisa de
   armazenamento persistente, armazenamento de objetos para arquivos e uma revisão de LGPD. Uma fonte oficial de CNPJ
   (Conecta gov.br) e, mais tarde, Open Finance por um parceiro ou agregador autorizado
   (Pluggy, Belvo) substituiriam o upload de arquivos; os dois precisam de acordos.
   Antes de uma versão hospedada: a senha compartilhada dos solicitantes chega ao parser de uploads, então é preciso adicionar
   limites contra planilhas e PDFs grandes demais ou "zip bomb", mandar o id do rascunho num header
   em vez da query string e limpar arquivos cuja linha no banco falhou.
3. **O modo só com regras é mais grosseiro.** Sem o modelo local, as saídas são marcadas como pessoais por
   palavras-chave (os exemplos da planilha da prefeitura: salão, escola, restaurante, lanchonete, farmácia…). Um negócio
   de comida que compra de um fornecedor de restaurantes pode ser contado a mais no C1; a visão do analista avisa
   quando o modelo não foi usado, e toda linha pode ser reclassificada.
4. **Recomendações futuras da revisão, não implementadas**: salvar o rascunho no aparelho,
   um número de protocolo, mover as perguntas eliminatórias para o começo, histórico de crédito, concentração
   de clientes / pejotização, teto do MEI, controle de registros, a pergunta do DAS, dimensionar o empréstimo
   pela capacidade de pagamento (hoje só aparece um "meses para pagar com folga" informativo).
