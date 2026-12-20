# OneX Agent - Module 06: AgentCore Runtime container (linux/arm64)
# The build context is bedrock-agentcore/ so the image can include shared/:
#   cd bedrock-agentcore && docker buildx build --platform linux/arm64 -f 06-identity/Dockerfile -t onex-agent .
# 06-identity/Dockerfile.dockerignore limits the context to the files below.
# No tokens, client secrets or user data are in the image: the user's tokens
# arrive with each request, the Ticket App tokens stay in the AgentCore
# Identity token vault, and conversations live in AgentCore Memory.

# ── Stage 1: install dependencies ─────────────────────────────────────────────
FROM python:3.13-slim AS builder
WORKDIR /build
COPY 06-identity/requirements.txt .
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

# ── Stage 2: runtime image ────────────────────────────────────────────────────
FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1
RUN useradd --create-home --uid 1000 onex
WORKDIR /app
COPY --from=builder /install /usr/local
COPY --chown=onex:onex 06-identity/agent.py 06-identity/config.py 06-identity/gateway.py 06-identity/identity.py 06-identity/knowledge_base.py 06-identity/memory.py ./
# Shared model catalog and price/usage helpers (single source for all modules)
COPY --chown=onex:onex shared/onex_usage.py shared/models.json ./
USER onex

# AgentCore Runtime sends requests to POST /invocations and GET /ping on 8080.
EXPOSE 8080

# opentelemetry-instrument sends agent traces to AgentCore Observability.
CMD ["opentelemetry-instrument", "python", "agent.py"]
