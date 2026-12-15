SHELL := /bin/bash
ROOT_DIR := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))

.PHONY: score-empreendedor demo test docker-build docker-run

score-empreendedor:
	@echo "Backend:  http://localhost:8010   (login: admin / $${APP_PASSWORD:-dev})"
	@echo "Frontend: http://localhost:5174"
	@trap 'kill 0' EXIT INT TERM; \
	( cd "$(ROOT_DIR)/score-empreendedor/server" && { [ -d node_modules ] || npm ci; } && APP_USERNAME=admin APP_PASSWORD=$${APP_PASSWORD:-dev} ADMIN_PASSWORD=$${APP_PASSWORD:-dev} HOST=127.0.0.1 PORT=8010 npm start ) & \
	( cd "$(ROOT_DIR)/score-empreendedor/frontend" && { [ -d node_modules ] || npm install; } && npm run dev -- --port 5174 ) & \
	wait

# Demo no notebook: CNPJs fictícios (outros CNPJs vão para a consulta real), três solicitações do seed analisadas com o modelo local
# (Ollama + LLM_MODEL, padrão gemma4:12b-mlx; só regras se ele não estiver rodando), depois o app.
# Formulário: http://localhost:5174  ·  Visão do analista: http://localhost:5174/?analista
# Extratos de exemplo para enviar: score-empreendedor/data/demo-arquivos/
LLM_MODEL ?= gemma4:12b-mlx
demo:
	@curl -sf http://localhost:11434/api/tags | grep -q '"$(LLM_MODEL)"' \
		&& echo "Ollama: $(LLM_MODEL) disponível" \
		|| echo "AVISO: Ollama sem $(LLM_MODEL) (rode 'ollama serve' e 'ollama pull $(LLM_MODEL)'); a análise usa só regras."
	cd "$(ROOT_DIR)/score-empreendedor/server" && { [ -d node_modules ] || npm ci; } && CNPJ_OFFLINE=1 LLM_MODEL=$(LLM_MODEL) npm run seed -- --reset
	@echo "Formulário: http://localhost:5174   Analista: http://localhost:5174/?analista   (login: admin / $${APP_PASSWORD:-dev})"
	@[ -f "$(ROOT_DIR)/score-empreendedor/.env" ] && grep -q '^APIFY_TOKEN=.' "$(ROOT_DIR)/score-empreendedor/.env" \
		&& echo "Apify: token encontrado (Instagram e Google Maps)" \
		|| echo "AVISO: sem APIFY_TOKEN em score-empreendedor/.env; Instagram e Maps ficam com o analista."
	@trap 'kill 0' EXIT INT TERM; \
	( cd "$(ROOT_DIR)/score-empreendedor" && set -a && { [ -f .env ] && . ./.env || true; } && set +a && cd server && APP_USERNAME=admin APP_PASSWORD=$${APP_PASSWORD:-dev} ADMIN_PASSWORD=$${APP_PASSWORD:-dev} HOST=127.0.0.1 PORT=8010 CNPJ_FIXTURES=1 LLM_MODEL=$(LLM_MODEL) npm start ) & \
	( cd "$(ROOT_DIR)/score-empreendedor/frontend" && { [ -d node_modules ] || npm install; } && npm run dev -- --port 5174 ) & \
	wait

# Testes do frontend, depois os do servidor Node (arquivos golden, testes portados, valores esperados vindos do Python) e a checagem de tipos.
# Sem Python: os valores esperados em JSON que estão no repositório estão congelados (golden/README.md).
test:
	cd "$(ROOT_DIR)/score-empreendedor/frontend" && { [ -d node_modules ] || npm install; } && npm test
	cd "$(ROOT_DIR)/score-empreendedor/server" && { [ -d node_modules ] || npm ci; } && npm test && npm run typecheck

# A imagem para deploy (score-empreendedor/Dockerfile): página compilada + API numa porta só, atrás de
# basic auth. Precisa de APP_PASSWORD no seu shell, por exemplo `APP_PASSWORD=... make docker-run`.
docker-build:
	docker build -t salvador-score "$(ROOT_DIR)/score-empreendedor"

docker-run: docker-build
	docker run --rm -p 8010:8080 -e APP_PASSWORD -e APP_USERNAME -e ADMIN_PASSWORD salvador-score
