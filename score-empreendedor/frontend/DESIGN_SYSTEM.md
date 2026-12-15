# Design system: CredSalvador Score Empreendedor

O visual vem do protótipo de solicitação do CredSalvador (o canvas do Design
"CredSalvador – Protótipo de solicitação"). Este arquivo guarda as regras. A
página ao vivo mostra cada token e widget renderizado com os componentes reais:

```
npm run dev        # depois abra http://localhost:5174/?design
```

Se mudar um token ou um widget, atualize este arquivo e também
`src/screens/DesignSystemScreen.jsx`.

## Princípios

- **Celular primeiro.** A maioria dos solicitantes preenche no celular, muitas
  vezes com pouca prática em formulários digitais. As áreas de toque têm pelo
  menos 44px, e cada linha de opção tem 48px. A barra de ações fica fixa no
  rodapé no celular.
- **Só tema claro.** Isso segue o canvas. A página não acompanha o modo escuro
  do celular (`<meta name="color-scheme" content="light">` e nenhum token
  escuro).
- **Nada de bibliotecas extras para campos.** Use elementos nativos e a
  formatação pt-BR da plataforma (`Intl`). O Radix é usado só no grupo de
  rádio e na barra de progresso.
- **Formatos brasileiros.** Datas em `DD/MM/AAAA`, dinheiro em `R$ 1.234,56`, e
  CPF e CNPJ com máscara e validação do dígito verificador.

## Tokens

Os tokens ficam em `src/styles/tokens.css` e são expostos ao Tailwind em
`tailwind.config.js`. Use o nome do Tailwind nos componentes. Nunca escreva um
hex direto.

| Tailwind | Token | Uso |
| --- | --- | --- |
| `bg-page` | `--page-plane` #FFFBFF | Fundo da página |
| `bg-surface` | `--surface-1` #FFFFFF | Cards, campos, cabeçalho |
| `bg-surface-container` | `--surface-container` #F4F1F7 | Painéis com perguntas de acompanhamento |
| `text-ink` / `-secondary` / `-muted` | `--text-*` | Texto principal / ajuda e legendas / placeholders e desabilitado |
| `border-outline` | `--outline` #77767F | Bordas dos campos |
| `border-outline-variant` | `--outline-variant` #C8C5D0 | Bordas dos cards |
| `border-border` | `--border-hairline` #E4E1E8 | Divisórias |
| `bg-accent` / `text-accent` | `--accent` #2D2D57 (azul-marinho) | Botão principal, títulos das etapas, rádio selecionado |
| `bg-accent-container` | `--accent-container` #E2E0F9 | Linha de opção selecionada |
| `text-rose` / `bg-rose-container` | `--rose` #A3416F / #FFD9E6 | Progresso, botão tonal, segmento ativo |
| `text-error` | `--error` #BA1A1A | Bordas e mensagens de erro |

Raios: `rounded-field` 4px (campos), `rounded-option` 12px (linhas de opção),
`rounded-card` 16px (cards e painéis), `rounded-full` (botões).

## Tipografia

Roboto 400, 500 e 700, carregada do Google Fonts em `index.html`.

| Papel | Classes |
| --- | --- |
| Título de boas-vindas | `text-[30px] sm:text-[40px] font-medium text-accent` |
| Título da etapa | `text-[26px] leading-8 font-medium text-accent` |
| Pergunta | `text-base leading-6 font-medium text-ink` (`labelClass()`) |
| Pergunta dentro de um painel | `text-[15px]` (`labelClass(true)`) |
| Resposta / texto | `text-base leading-6` |
| Ajuda, erros | `text-[13px] leading-[18px]`, o menor tamanho que usamos |

## Layout

- **Coluna:** `max-w-3xl` no formulário e `max-w-5xl` na galeria `/?design` (`AppShell wide`).
  A margem lateral é 20px no celular e 32px a partir do breakpoint `sm`. O
  cabeçalho, o conteúdo e a barra de ações usam a mesma margem.
- **Grade da etapa:** uma coluna no celular, duas a partir de `sm`. Um campo
  ocupa as duas colunas, a menos que defina `width: "half"`.
- **Regra de alinhamento:** rótulo em cima, depois o campo de 56px, depois a
  ajuda ou o erro *abaixo* do campo. A ajuda nunca fica entre o rótulo e o
  campo, então dois campos de meia largura sempre alinham as caixas.
- **Botão Voltar:** botões de texto que começam uma linha usam `-ml-4`, para o
  ícone alinhar com a borda do conteúdo, e não com o fundo do hover.

## Widgets

Cada widget é guiado por uma definição de campo em `src/scoring/intake.js` ou
`src/scoring/fields.js` e renderizado por `components/Question.jsx`.

| `type` do campo | Componente | Notas |
| --- | --- | --- |
| `text` | `TextQuestion` | `mask` (CPF `999.999.999-99`, CNPJ), `prefix: "R$"` com `transform: maskBRLCents` (os dígitos entram pela direita, como nos apps de banco), `suffix: "%"`, `multiline`. Os erros aparecem ao sair do campo, ou durante a digitação com `showErrorWhileTyping`. |
| `date` | `DateQuestion` | Veja abaixo. |
| `single-select` | `RadioQuestion` | A linha inteira de 48px é a área de toque; a linha selecionada ganha `bg-accent-container`. Opções curtas (≤32 caracteres) usam duas colunas a partir de `sm`. As mais longas usam uma por linha. `variant: "segmented"` serve para escolher entre dois caminhos (planilha / manual). |
| `text` + `suggest` | `TextQuestion` | Sugere uma correção abaixo do campo ("Você quis dizer maria@gmail.com? Corrigir"). Usado no e-mail. |
| `multi-select` | `CheckboxQuestion` | As mesmas linhas dos rádios, duas colunas a partir de `sm`. `layout: "stacked"` mantém uma por linha; os `followUps` de uma opção aparecem num painel recuado abaixo dela enquanto estiver marcada (C3 locais de venda). |
| `file` | `FileQuestion` | Botão tonal "Anexar"; só o nome do arquivo é guardado (ainda não há endpoint de upload). `validate(fileName)` rejeita um arquivo com um erro na linha (extrato: só OFX). `variant: "compact"` é o link em estilo texto "Anexar evidência". |
| `list` | `ListQuestion` | Um card com contorno por linha ("Item 1", "Produto/serviço 1"), com as `columns` como campos, um botão de remover quando há duas linhas ou mais, e um botão com contorno "Adicionar outro…". A resposta é um array de objetos, um por linha. |
| `total` | `TotalQuestion` | Soma somente leitura numa caixa `accent-container`; `error-container` e um alerta quando passa do limite. O valor é guardado nas respostas por `compute(answers)` (B3 = soma dos itens de B4). |
| `notice` | `NoticeCard` | Card bloqueante `error-container`, com um "Encerrar solicitação" opcional (botão `danger`). Não é um campo: não guarda nada. |
| `group` | painel em `Question` | Card `bg-surface-container` com perguntas de acompanhamento. Só aparece quando o `showIf` dele passa. |

### Campo de data

Uma caixa de digitação, `DD/MM/AAAA`, com um botão de calendário dentro dela, à direita.

- A digitação usa o teclado numérico (`inputMode="numeric"`) e as barras
  entram sozinhas. O preenchimento automático do navegador funciona
  (`autoComplete="bday"`).
- O botão de calendário abre o **seletor de data do próprio celular**: a roda
  no iOS, o calendário no Android, o do navegador no desktop. O botão é o
  `<input type="date">` de verdade, transparente e por cima do ícone, então o
  toque abre o seletor direto, mesmo em navegadores sem `showPicker()`. Ele
  abre na data digitada, ou em hoje quando não há nada válido digitado. Não há
  ano inicial pré-definido: uma data pré-definida não pode ser escolhida,
  porque escolhê-la não dispara mudança. O intervalo vai de 1900 até hoje.
- Datas coladas ou preenchidas automaticamente são convertidas, não
  remascaradas: `1985-03-14` e `7/3/1985` viram `DD/MM/AAAA`
  (`normalizeTypedDate`).
- A resposta é sempre guardada como `DD/MM/AAAA`. `dateToISO` e `isoToDate` em
  `intake.js` convertem de e para o valor ISO do seletor; `dateToISO` não
  retorna nada para uma data impossível, como 31/02.
- Por que não usar uma biblioteca de calendário: GOV.UK, NHS e USWDS recomendam
  digitar a data de nascimento, e um calendário em JavaScript pesa mais. O
  seletor nativo já fica certo em qualquer celular.

### Botões

- `primary`: azul-marinho preenchido, um por tela ("Seguinte", "Enviar").
- `tonal`: rosa, para ações secundárias dentro do conteúdo ("Anexar extrato").
- `outlined`: para adicionar outra linha a uma lista ("Adicionar outro item").
- `danger`: vermelho preenchido, só para encerrar uma solicitação ("Encerrar solicitação").
- `secondary`: só texto ("Voltar", "Editar").

Todos os botões são pílulas de 48px com um ícone à esquerda.

## Ícones

SVGs de traço inline em `components/Icons.jsx`, grade de 24px, traço de 2px,
`currentColor`. Nunca use emoji. Ícones decorativos levam `aria-hidden`, e
botões só com ícone levam `aria-label`.
