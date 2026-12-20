# OneX Agent - Module 03: AgentCore Runtime container (linux/arm64)
# The build context is bedrock-agentcore/ so the image can include shared/:
#   cd bedrock-agentcore && docker buildx build --platform linux/arm64 -f 03-kb/Dockerfile -t onex-agent .
# 03-kb/Dockerfile.dockerignore limits the context to the files below.
# The rule documents (knowledge/) are NOT in the image: they live in S3 and the
# Bedrock Managed Knowledge Base, so they can change without a rebuild.

# ── Stage 1: install dependencies ─────────────────────────────────────────────
FROM python:3.13-slim AS builder
WORKDIR /build
COPY 03-kb/requirements.txt .
RUN pip install --no-cache-dir --prefix=/install -r requirements.txt

# ── Stage 2: runtime image ────────────────────────────────────────────────────
FROM python:3.13-slim
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1
RUN useradd --create-home --uid 1000 onex
WORKDIR /app
COPY --from=builder /install /usr/local
COPY --chown=onex:onex 03-kb/agent.py 03-kb/config.py 03-kb/knowledge_base.py 03-kb/tickets.py ./
# Shared model catalog and price/usage helpers (single source for all modules)
COPY --chown=onex:onex shared/onex_usage.py shared/models.json ./
USER onex

# AgentCore Runtime sends requests to POST /invocations and GET /ping on 8080.
EXPOSE 8080

# opentelemetry-instrument sends agent traces to AgentCore Observability.
CMD ["opentelemetry-instrument", "python", "agent.py"]
