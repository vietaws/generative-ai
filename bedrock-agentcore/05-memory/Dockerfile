# OneX Agent - Module 05: AgentCore Runtime container (linux/arm64)
# The build context is bedrock-agentcore/ so the image can include shared/:
#   cd bedrock-agentcore && docker buildx build --platform linux/arm64 -f 05-memory/Dockerfile -t onex-agent .
# 05-memory/Dockerfile.dockerignore limits the context to the files below.
# No ticket data and no API credentials are in the image: tickets come from the
# legacy Ticket API through AgentCore Gateway, and the Gateway holds the OAuth
# client (AgentCore Identity token vault).
# No conversation or user data either: AgentCore Memory stores it, keyed by
# actor and session; the image only knows the Memory ID (SSM).

# ── Stage 1: install dependencies ─────────────────────────────────────────────
FROM python:3.13-slim AS builder
WORKDIR /build
COPY 05-memory/requirements.txt .
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

# ── Stage 2: runtime image ────────────────────────────────────────────────────
FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1
RUN useradd --create-home --uid 1000 onex
WORKDIR /app
COPY --from=builder /install /usr/local
COPY --chown=onex:onex 05-memory/agent.py 05-memory/config.py 05-memory/gateway.py 05-memory/knowledge_base.py 05-memory/memory.py ./
# Shared model catalog and price/usage helpers (single source for all modules)
COPY --chown=onex:onex shared/onex_usage.py shared/models.json ./
USER onex

# AgentCore Runtime sends requests to POST /invocations and GET /ping on 8080.
EXPOSE 8080

# opentelemetry-instrument sends agent traces to AgentCore Observability.
CMD ["opentelemetry-instrument", "python", "agent.py"]
