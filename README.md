# Salvador: projeto da City Data Alliance

Este repositório veio do monorepo `projectsbyif/cda_5`, onde ficava na pasta `salvador/`.

Aqui está o trabalho para o caso de uso de Salvador na Coorte 5 da City Data Alliance (CDA).
O objetivo é redesenhar o programa de microcrédito da cidade (Cred Salvador, ~92% de
inadimplência) em torno de um score de preparo para o crédito do empreendedor. Assim, cada
solicitante é encaminhado ao produto de crédito ou apoio certo antes da liberação, em vez de
receber só um "aprovado" ou "negado".

## Conteúdo

| Caminho | O que é |
| --- | --- |
| [`credit-scoring-without-training-data.md`](credit-scoring-without-training-data.md) | A metodologia do score: como montar um score confiável sem dados históricos de pagamento de empréstimos (scorecard especialista / índice composto, shadow scoring para evitar viés de seleção, plano de janela de resultado para as próximas coortes). Leia antes de mexer em qualquer lógica de score. |
| [`score-empreendedor/`](score-empreendedor/) | O app web do questionário que implementa essa metodologia: frontend React/Vite/Tailwind + backend Node (Fastify)/SQLite. Tem o próprio [README](score-empreendedor/README.md), com instruções para rodar, notas de arquitetura e decisões em aberto. |
| `Makefile` | Alvos para rodar e testar cada subprojeto deste repositório (veja abaixo). |

## Como rodar

Na raiz do repositório:

```
make score-empreendedor   # roda um subprojeto específico (backend + frontend)
make test                 # roda os testes de todos os subprojetos
```

## Perguntas frequentes

### Como o LLM é configurado e como ele funciona na aplicação?

O app usa um modelo local pelo [Ollama](https://ollama.com), por padrão o `gemma4:12b-mlx`. Nenhum dado
vai para um serviço de IA externo. O cliente fica em `score-empreendedor/server/src/llm.ts` e usa o AI SDK
(`ai` + `ollama-ai-provider-v2`), com temperatura 0 e respostas validadas por schemas `zod`.

O modelo só **rotula e resume**; ele nunca calcula números nem decide o score:

- classifica linhas do extrato que as regras não reconheceram (`analysis/classify.ts`);
- mapeia colunas desconhecidas de CSV/planilhas (`statements/tabular.ts`) e páginas de PDF (`statements/pdf.ts`);
- escreve resumos curtos e reescreve as atividades do CNPJ em palavras simples (`analysis/summary.ts`,
  `analysis/business.ts`).

Se o Ollama não estiver rodando, ou com `LLM_DISABLED=1`, tudo continua funcionando só com regras, e a
visão do analista avisa isso.

| Variável | Padrão | Para quê |
| --- | --- | --- |
| `OLLAMA_URL` | `http://localhost:11434` | Onde o Ollama está |
| `LLM_MODEL` | `gemma4:12b-mlx` | Modelo usado |
| `LLM_TIMEOUT` | `180` | Tempo máximo por chamada, em segundos |
| `LLM_DISABLED` | (vazio) | `1` desliga o modelo (só regras) |
| `LLM_PROVIDER` | `ollama` | Único provedor por enquanto; outro provedor é mais um `case` em `createClient` |

### Como configurar o LLM num deploy remoto?

A imagem do container não tem Ollama. Num deploy há três caminhos, do mais simples ao que exige código:

**1. Só regras (funciona hoje).** `LLM_DISABLED=1`, ou simplesmente nenhum Ollama alcançável. O score é o
mesmo (o modelo nunca entra nele); perde-se a classificação das linhas que as regras não reconhecem, o
mapeamento automático de colunas/PDFs estranhos e os resumos. É o modo mais seguro para LGPD.

**2. Ollama em outro servidor (funciona hoje).** Rode o Ollama numa máquina com GPU e aponte o app para ela:

```
LLM_PROVIDER=ollama
OLLAMA_URL=https://ollama.exemplo.interno
LLM_MODEL=gemma4:12b-mlx
```

O app checa `OLLAMA_URL/api/tags` e cai para só regras se o modelo não estiver lá. O Ollama não tem
autenticação: deixe-o numa rede privada (VPC, VPN) ou atrás de um proxy com autenticação, nunca aberto na
internet. Os extratos continuam numa máquina sob seu controle.

**3. OpenRouter ou outro provedor hospedado (precisa de código).** Hoje `createClient` em
`score-empreendedor/server/src/llm.ts` só conhece `ollama`. Como o app já usa o AI SDK, um provedor novo é
mais um `case`. Exemplo com OpenRouter, que expõe uma API compatível com a da OpenAI:

```bash
cd score-empreendedor/server && npm install @ai-sdk/openai-compatible   # escolha a versão compatível com ai@7
```

```ts
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

// dentro do switch de createClient:
case "openrouter": {
  if (!env.OPENROUTER_API_KEY) throw new Error("Sem OPENROUTER_API_KEY.");
  const openrouter = createOpenAICompatible({
    name: "openrouter",
    baseURL: "https://openrouter.ai/api/v1",
    apiKey: env.OPENROUTER_API_KEY,
  });
  return new AiSdkClient(model, openrouter(model), timeoutMs);
}
```

```
LLM_PROVIDER=openrouter
LLM_MODEL=google/gemma-3-12b-it   # qualquer id de modelo do OpenRouter que aceite saída JSON estruturada
OPENROUTER_API_KEY=...
```

O `AiSdkClient` já envia temperatura 0, schema de saída e uma tentativa só, então nada mais muda.
`defaultClient` só checa disponibilidade para o Ollama; para outros provedores, uma falha na chamada vira
`LLMUnavailable` e a análise segue só com regras. O mesmo vale para Vertex AI, OpenAI ou Anthropic: troque
o pacote do provedor (`@ai-sdk/google-vertex`, `@ai-sdk/openai`, `@ai-sdk/anthropic`) e as credenciais.

Antes de usar um provedor hospedado:

- **Os extratos saem da sua infraestrutura.** Linhas de extrato, nomes de contrapartes e atividades do
  CNPJ vão para o OpenRouter e para o provedor do modelo. Isso precisa de revisão de LGPD e de mudança no
  aviso de privacidade (`frontend/src/components/PrivacyNotice.jsx`), que hoje promete "sem IA".
- No OpenRouter, restrinja os provedores a quem não guarda nem treina com os dados (configurações de
  privacidade da conta / roteamento por provedor) e, se possível, a provedores com servidores no Brasil.
- O cache de rótulos usa o nome do modelo na chave, então trocar `LLM_MODEL` refaz a
  classificação.
- Adicione `OPENROUTER_API_KEY` ao `.env.example` e ao gerenciador de segredos do deploy.

### Para que serve o Apify?

O [Apify](https://apify.com) busca dados **públicos** da presença online do negócio
(`score-empreendedor/server/src/social.ts`):

- **Instagram** (actor `apify~instagram-scraper`): seguidores, posts das últimas 4 semanas e engajamento
  do perfil que o solicitante informou. Alimenta o fator D2.
- **Google Maps** (actor `compass~crawler-google-places`): nota, avaliações e se o lugar está fechado,
  quando o solicitante diz ter "loja física". Serve como evidência de D1 para o analista.

Precisa de `APIFY_TOKEN` em `score-empreendedor/.env` (ignorado pelo git). Cada chamada é cobrada pelo
Apify, então os resultados ficam em cache por uma semana. Sem o token nada é buscado e o D2 fica para o
analista avaliar. Na demo, os perfis fictícios de `server/src/demo/social_fixtures.json` são usados primeiro.

### Como rodar o app localmente?

Precisa de Node 24 e, para o LLM, do Ollama. As variáveis de ambiente estão explicadas em
[`.env.example`](.env.example) (copie para `score-empreendedor/.env`).

```
ollama serve                 # em outro terminal
ollama pull gemma4:12b-mlx   # só na primeira vez
make demo
```

O `make demo` cria três pedidos fictícios (Maria, Joana e Carla) e sobe o backend em :8010 e o frontend em
http://localhost:5174. A visão do analista fica em http://localhost:5174/?analista. Usuário `admin`, senha
`dev` (ou o valor de `$APP_PASSWORD`). O navegador pede esse login também ao consultar o CNPJ no formulário.
Detalhes em [`score-empreendedor/README.md`](score-empreendedor/README.md#a-demo-no-notebook).

### Como fazer o deploy?

**TODO (a ser feito pela equipe que assume o projeto).** Ainda não há deploy definido para este
repositório. O que já existe é o [`Dockerfile`](score-empreendedor/Dockerfile), que gera uma imagem com a
página e a API numa porta só (`make docker-run` testa a imagem localmente em :8010). Falta decidir e
documentar aqui:

- [ ] Onde hospedar (provedor e região), levando em conta a LGPD.
- [ ] Armazenamento persistente para o SQLite e para os arquivos enviados (hoje ficam no disco do container).
- [ ] Como guardar os segredos (`APP_PASSWORD`, `ADMIN_PASSWORD`, `APIFY_TOKEN`; lista completa em [`.env.example`](.env.example)).
- [ ] Qual LLM usar em produção (a imagem não tem Ollama; veja [Como configurar o LLM num deploy remoto?](#como-configurar-o-llm-num-deploy-remoto)).
- [ ] O valor de `RETENTION_HOURS` e o texto do aviso de privacidade
  (`score-empreendedor/frontend/src/components/PrivacyNotice.jsx`), que precisa refletir a hospedagem escolhida.

## Por que o problema é mais difícil do que parece

Salvador não tem dados históricos de inadimplência que sirvam (o programa anterior durou
pouco). A população de solicitantes tem pouca familiaridade com ferramentas digitais. E a
pergunta de fundo, quem recebe crédito, traz risco real de discriminação se o score usar os
sinais errados. Todo subprojeto aqui deve manter três coisas:

1. **Nada de score caixa-preta.** Pesos e lógica precisam ser inspecionáveis e explicáveis
   para um empreendedor sem formação técnica e para o especialista que analisa o caso. Veja
   no documento de metodologia o argumento contra o score só algorítmico, a favor de um
   enquadramento de orientação com uma pessoa no circuito.
2. **Campos demográficos e de contexto nunca entram no score.** Raça, situação no CadÚnico,
   benefícios sociais e campos parecidos servem só para monitorar equidade. Garanta isso no
   código (uma flag do tipo `scoreExcluded`), não só por convenção.
3. **Nada aqui decide um crédito real sem um especialista no circuito**, pelo menos até um
   período de shadow scoring ter rodado de fato e sido validado (veja a seção de reject
   inference / viés de seleção no documento de metodologia).

## Tratamento de dados

Os dados financeiros dos solicitantes são sensíveis pela LGPD. Não faça commit de dados reais
de solicitantes, exportações ou capturas de tela de envios reais neste repositório. Os dados
de exemplo e de teste em qualquer pasta `tests/` daqui devem ser sintéticos. Os acordos
formais de compartilhamento de dados (por exemplo, com o Banco do Nordeste) ficam fora deste
repositório. Trate qualquer referência a um conjunto de dados real aqui como um ponteiro, não
uma cópia.

## Convenções para adicionar um novo subprojeto

Siga o padrão que `score-empreendedor/` já usa:

- Cada subprojeto tem a própria árvore de dependências: um `package.json` para Node
  (`score-empreendedor/server`, `score-empreendedor/frontend`), ou o próprio `pyproject.toml`
  e virtualenv para um backend Python. Nada é compartilhado entre subprojetos.
- `score-empreendedor/` é Node: Fastify + `better-sqlite3`, rodado direto pelo Node 24 (sem
  etapa de build). Um backend Python usaria `sqlite3` puro.
- Adicione um alvo `make <nome>` no `Makefile` da raiz para rodar frontend e backend juntos.
  Estenda o alvo `test` para incluir os testes do novo subprojeto.
- Dê ao subprojeto o próprio `README.md`, explicando como rodar e as decisões em aberto que
  ainda dependem de um especialista do domínio ou de uma parte interessada. Não deixe essas
  decisões escondidas só no histórico do chat ou nas mensagens de commit.
