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
