# OneX Agent - Module 08: AgentCore Runtime container (linux/arm64)
# The build context is bedrock-agentcore/ so the image can include shared/:
#   cd bedrock-agentcore && docker buildx build --platform linux/arm64 -f 08-browser/Dockerfile -t onex-agent .
# 08-browser/Dockerfile.dockerignore limits the context to the files below.
# No tokens, client secrets or user data are in the image: the user's tokens
# arrive with each request, the Ticket App tokens stay in the AgentCore
# Identity token vault, and conversations live in AgentCore Memory.
# No browser either: Chrome runs in AgentCore Browser; Playwright only connects to it.

# ── Stage 1: install dependencies ─────────────────────────────────────────────
FROM python:3.13-slim AS builder
WORKDIR /build
COPY 08-browser/requirements.txt .
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

# ── Stage 2: runtime image ────────────────────────────────────────────────────
FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1
# Playwright's Node.js driver needs libatomic (not in the slim image). Only the
# driver runs here; it talks CDP to Chrome in AgentCore Browser.
RUN apt-get update \
 && apt-get install -y --no-install-recommends libatomic1 \
 && rm -rf /var/lib/apt/lists/*
RUN useradd --create-home --uid 1000 onex
WORKDIR /app
COPY --from=builder /install /usr/local
COPY --chown=onex:onex 08-browser/agent.py 08-browser/browser.py 08-browser/config.py 08-browser/gateway.py 08-browser/identity.py 08-browser/knowledge_base.py 08-browser/memory.py ./
# Shared model catalog and price/usage helpers (single source for all modules)
COPY --chown=onex:onex shared/onex_usage.py shared/models.json ./
USER onex

# AgentCore Runtime sends requests to POST /invocations and GET /ping on 8080.
EXPOSE 8080

# opentelemetry-instrument sends agent traces to AgentCore Observability.
CMD ["opentelemetry-instrument", "python", "agent.py"]
