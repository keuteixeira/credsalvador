# Snapshot golden do backend Python

O que o backend Python produzia, salvo em JSON para que o servidor Node (`../server/`) possa ser conferido contra ele. O backend saiu do código; este snapshot agora está congelado.
Qualquer diferença na saída do Node é bug até alguém explicar. Todos os dados são fictícios.

## Estrutura

- `fixtures/`: arquivos de entrada. Para cada cenário (`organizada`, `mistura`, `irregular`): PDF (simples e com senha `12345`), OFX, CSV do Nubank, CSV com ponto e vírgula e uma linha `SALDO ANTERIOR`, xlsx, ods, JSON do Open Finance. Além disso: `organizada.xls`; os cinco extratos de exemplo `maria-*` que o `make demo` copia para a pasta `data/demo-arquivos/` (ignorada pelo git); os arquivos que o seed envia (`seed-*`); os casos pequenos inline do antigo `tests/test_statements.py` (`inline-*`: QIF com datas americanas e brasileiras, o PDF com senha do C6, esquisitices de OFX/CSV); e os arquivos corrompidos (`corrupt-*`).
- `transactions/<fixture>.json`: saída do `parse_statement` para cada fixture: status, formato, método, banco, conta, período, transações, saldos, avisos e as senhas tentadas. Nos PDFs com senha, `without_password` é o status quando nenhuma senha é informada.
- `analysis/<case>.json`: a análise de cada solicitação de demo do seed (`job.analyse`): dados do CNPJ, flags, transações unidas e classificadas, estatísticas, fluxos, cobertura, descrição do negócio, score e resumo.

Toda extensão em `SUPPORTED_EXTENSIONS` tem uma fixture (`.ofx .csv .txt .xlsx .xls .ods .qif .json .pdf`).

## Congelado: nada de regenerar

Nada aqui é regenerado mais: o `make test` não roda mais Python, então os JSON e as fixtures são
os valores esperados que estão no repositório. Eles foram gerados por `python -m backend.demo.golden` (e pelos scripts em `server/tests/`, `server/tests/fixtures/` e `server/scripts/`, todos `.py`) no commit `projectsbyif/cda_5@5b3204e`, o último com o backend Python. Condições: só regras (`LLM_DISABLED=1`), respostas de CNPJ vindas das fixtures,
sem consultas a redes sociais, "hoje" fixado em 2026-12-02. Os PDFs embutem uma data de criação, então regravá-los muda os bytes.
O `organizada.xls` veio do writer `xlwt`. Para regenerar algo de propósito, clone `projectsbyif/cda_5` e faça checkout de `5b3204e`
(`git clone https://github.com/projectsbyif/cda_5 ../cda5-python && git -C ../cda5-python checkout 5b3204e`). Lá os arquivos ficam em `salvador/score-empreendedor/`. Rode o script lá, copie o resultado para cá e explique no PR por que a resposta do Python mudou.
Um teste Node que falha contra este snapshot é bug do Node até alguém mostrar que a resposta do Python estava errada.

## Regra de comparação

- Strings, datas e valores Decimal precisam bater exatamente. Valores são strings (`"-75.90"`), nunca floats.
- Estatísticas float (pandas, em `analysis/*.json`: `statement.stats`, fluxos e score) precisam bater até 2 casas decimais: somar em outra ordem pode mudar o último dígito.

## O que não está coberto

Extratos bancários reais. Não há nenhum no repositório, só os arquivos de demo gerados. Se chegarem, mantenha os golden deles fora do git, a menos que alguém confirme que pode: continua sendo dado financeiro. O teste de PDF que compararia o LiteParse com o pdfplumber nesses arquivos está descrito no README (ele precisa de `projectsbyif/cda_5@5b3204e`).
