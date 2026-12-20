# Module 03 — Knowledge Base

In module 02 the ticket rules (SLA, overdue, escalation) were written inside OneX Agent's system prompt. Changing one rule meant editing `agent.py`, rebuilding the image and redeploying the Runtime, and the rules covered only a few lines. In this module the rules move into **Vietnamese rule documents** in Amazon S3, indexed by an **Amazon Bedrock Managed Knowledge Base**. OneX Agent looks them up with a new tool, `retrieve_rules`, and cites every rule as `file#section`. The QA/QC or operations team can now change a rule, re-sync, and the next answer changes, with no rebuild or redeploy.

| | Module 02 | Module 03 |
|---|---|---|
| Where the rules live | About 10 lines in the system prompt | 23 Vietnamese Markdown sections in S3 (`knowledge/`) |
| How a rule changes | Edit code, rebuild image, redeploy Runtime | Edit a document, `aws s3 sync`, start a sync job |
| Answers cite a source | No | Yes, `(Nguồn: 04-leo-thang.md#chuoi-lanh)`; the citation comes from the S3 key, never from the model |
| Unknown rule | The model may answer from general knowledge | "Chưa tìm thấy quy định này trong tài liệu quy tắc" |
| New tool | — | `retrieve_rules(query)` → `bedrock-agent-runtime:Retrieve` |
| New config (SSM) | `model_id` | + `knowledge_base_id`, `kb_num_results` |
| Ticket data | 8 hardcoded tickets | Unchanged (the real Ticket API arrives in module 04) |

```mermaid
flowchart LR
  UI[OneX UI<br/>localhost:8000] --> Dev[dev_server.py] -->|InvokeAgentRuntime| RT[AgentCore Runtime<br/>onex_agent]
  RT -->|startup| SSM[SSM /onex-agent/*<br/>model_id, knowledge_base_id, kb_num_results]
  RT --> Model[Bedrock model]
  RT -->|retrieve_rules<br/>bedrock:Retrieve| KB[Bedrock Managed KB<br/>onex-agent-kb]
  KB -->|sync job| S3[(S3 onex-agent-kb-account<br/>Vietnamese rule documents)]
  QA[QA/QC edits a rule] -->|aws s3 sync| S3
  RT --> CW[CloudWatch logs<br/>GenAI Observability]
```

### Why a Bedrock Managed Knowledge Base

| | Bedrock Managed KB (used here) | Customer-managed KB (vector store you run) |
|---|---|---|
| Setup | KB + S3 data source; Bedrock runs the index | Create a vector store (OpenSearch Serverless, S3 Vectors, Aurora…), the index and the field mapping first |
| Embeddings and reranking | Managed models, no extra charge | You choose and pay for the embedding model; reranker optional |
| Search | Hybrid (keyword + semantic) | Semantic by default; hybrid depends on the store |
| Available in `ap-southeast-1` | Yes ([Regions](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-regions.html)) | Yes |
| Retrieve call | `managedSearchConfiguration` | `vectorSearchConfiguration` |

Scenarios: a demo or a small rule set that business users edit → Managed KB. You must reuse an existing vector database or control the index yourself → Customer-managed KB. Source: [Build a managed knowledge base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-build-managed.html).

## Files

```text
03-kb/
├── agent.py            # module 02 agent + retrieve_rules tool; inline rules removed from the prompt
├── knowledge_base.py   # Retrieve wrapper: managedSearchConfiguration, citations from S3 keys, error codes, call counter
├── config.py           # SSM → env var → default for model_id, knowledge_base_id, kb_num_results
├── tickets.py          # identical copy of 01-first-agent/tickets.py (a test checks this)
├── knowledge/          # the rule documents (uploaded to S3, NOT in the image)
│   ├── 01-phan-loai/        # category guide: tong-quan, technical, business, account, leave, device
│   ├── 02-uu-tien-sla/      # sla-theo-do-uu-tien, quy-tac-qua-han, danh-gia-uu-tien, khong-doi-uu-tien-qua-api
│   ├── 03-huong-dan-xu-ly/  # trang-thai-va-ghi-chu + a 4-step playbook per category
│   └── 04-leo-thang/        # nguyen-tac-chung, an-toan-thuc-pham, chuoi-lanh, ticket-cao-qua-han, ...
├── iam/
│   ├── kb-service-trust-policy.json   # KB service role: only bedrock.amazonaws.com in this account
│   ├── kb-service-policy.json         # KB service role: read only the rules bucket
│   └── kb-retrieve-policy.json        # Runtime role: bedrock:Retrieve on this one KB
├── Dockerfile, Dockerfile.dockerignore, requirements*.txt
└── tests/
```

The documents are a condensed Vietnamese version of `quick/space/01-04` (the AWS Quick space for the same Ticket App), with escalation contacts added. **One file per section** (`knowledge/<document>/<section>.md`) is a deliberate choice: the tool turns the S3 key `04-leo-thang/chuoi-lanh.md` into the citation `04-leo-thang.md#chuoi-lanh`, so every citation points at a section that was really retrieved, and a rule owner edits one small file.

What changed in `agent.py`:

```python
@tool
def retrieve_rules(query: str) -> dict:          # new tool
    return rules.retrieve(query)                 # {"results": [{"citation", "text", "score"}], ...}

# System prompt: the "Quy tắc ticket" section (SLA hours, overdue, escalation) is gone.
# New "Company rules (knowledge base)" section: always call retrieve_rules before stating a rule,
# cite (Nguồn: <citation>), never fill gaps from general knowledge.
```

The response contract is unchanged; `usage` gets one extra field:

```json
{"result": "SLA ticket ưu tiên Cao là 4 giờ … (Nguồn: 02-uu-tien-sla.md#sla-theo-do-uu-tien)",
 "usage": {"modelId": "global.amazon.ergo-1.0", "inputTokens": 5764, "outputTokens": 1069,
           "latencyMs": 6669, "costUsd": 0.006706, "kbRetrievals": 2, "…": "…"}}
```

`costUsd` is **model tokens only**. `kbRetrievals` is the number of `Retrieve` calls for this prompt, which the knowledge base bills separately (see Cost below). The OneX UI does not show `kbRetrievals` yet; it is in the response and in the `Usage session=…` log line.

## Cost

> **Creates AWS resources** in `ap-southeast-1`: S3 bucket `onex-agent-kb-<account>`, IAM role `OneXAgentKbRole`, Bedrock Managed Knowledge Base `onex-agent-kb` with data source `onex-rules`, inline policy `OneXAgentKnowledgeBaseAccess` on `OneXAgentRuntimeRole`, and two SSM parameters.

| Item | Price (Bedrock pricing page, checked 2026-12-17) | This demo |
|---|---|---|
| Managed KB index storage | $5.00 per GB of raw data per month | ~35 KB of Markdown, a fraction of a cent |
| Retrieve API | $1.00 per 1,000 calls | 1–2 calls per rule question (`kbRetrievals`) |
| Managed parser, embeddings, reranker | $0 | — |
| Model tokens | `shared/models.json` | Shown as **Cost** in the UI; retrieved passages add input tokens |
| S3, Runtime, CloudWatch | Standard rates | As in module 02 |

Source: [Amazon Bedrock pricing → Knowledge Bases → Managed Knowledge Bases](https://aws.amazon.com/bedrock/pricing/).

## Step 1 — Test locally

```bash
cd bedrock-agentcore/03-kb
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -q tests            # no AWS calls

# Run the Runtime HTTP server on localhost:8080 without SSM
SSM_ENABLED=false AWS_REGION=ap-southeast-1 python agent.py
```

Without a KB ID the agent still starts, and rule questions get "tài liệu quy tắc đang tạm thời không khả dụng" (it does not guess). After act 2 below you can run the same local agent against the real KB, using your own AWS credentials (they need `bedrock:Retrieve`):

```bash
SSM_ENABLED=false AWS_REGION=ap-southeast-1 ONEX_AGENT_KB_ID="$KB_ID" python agent.py
curl -s -X POST localhost:8080/invocations -H 'Content-Type: application/json' \
  -d '{"prompt":"Ticket ưu tiên cao có SLA bao lâu, khi nào escalate?"}' | jq
```

The OneX UI also works against the local agent: set the Runtime ARN to `http://localhost:8080` on the config page.

## Step 2 — Demo script

**Story.** Viet Tran's OneX Agent from module 02 already answers ticket questions from the OneX UI. This morning the QA/QC lead asks: "Nếu kho lạnh Bình Dương báo động nhiệt độ thì OneX có biết phải báo cho ai không?" It does not: the module 02 prompt only says "escalate to the department head", with no names, and the rules for categories, playbooks and food safety are missing completely. Viet could paste more rules into the prompt, but every change would then need him to rebuild and redeploy, and next week the cold-store manager changes. Instead he moves the rules into documents the QA/QC team owns, and OneX Agent reads them on every question.

| Act | What Viet Tran does | What it proves |
|---|---|---|
| 1. The rule gap | Ask the module 02 agent "Kho lạnh Bình Dương báo động nhiệt độ thì phải báo cho ai?"; show the 10-line rules section in `02-runtime/agent.py` | Rules in a prompt are short, unowned, and change only with a redeploy |
| 2. Rules become documents | Create the bucket, upload `knowledge/`, create the Managed KB and sync; test retrieval | Bedrock indexes Vietnamese Markdown with no vector database to run |
| 3. OneX reads the rules | Grant `bedrock:Retrieve`, set SSM, deploy the new image; ask "Ticket ưu tiên cao có SLA bao lâu, khi nào escalate?" | Answers come from the documents and cite `file#section` |
| 4. Rules + ticket data | "TK-000001 có cần escalate không? Báo cho ai?" | The agent combines a ticket's real fields with the matching rule |
| 5. Change a rule without a redeploy | Change the cold-store contact in `chuoi-lanh.md`, sync, ask again | The next answer changes; image and Runtime untouched |
| 6. Grounded, not guessed | "Công ty có chính sách thưởng Tết thế nào?"; then show logs and the trace | Out-of-scope questions are refused; every lookup is visible |

### Before the demo

- Module 02 act 1 is done: Runtime `onex_agent` is `READY`, role `OneXAgentRuntimeRole` and `/onex-agent/model_id` exist, and the OneX UI talks to it. Keep the current module 02 image URI for act 1 (`aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" --query agentRuntimeArtifact`).
- Your identity can create S3 buckets, IAM roles (and `iam:PassRole` for `OneXAgentKbRole` to `bedrock.amazonaws.com`), Bedrock knowledge bases and data sources, and update the Runtime.
- Step 1 passes.
- Optional, to save time on stage: do act 2 (KB creation takes a few minutes) and the image build in act 3.3 before the audience arrives.

Run every command from `bedrock-agentcore/03-kb` in **one terminal**; later steps reuse the shell variables.

```bash
cd bedrock-agentcore/03-kb
export REGION=ap-southeast-1
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
KB_BUCKET=onex-agent-kb-$ACCOUNT_ID
RUNTIME_ID=$(aws bedrock-agentcore-control list-agent-runtimes \
  --query "agentRuntimes[?agentRuntimeName=='onex_agent'].agentRuntimeId | [0]" --output text)
RUNTIME_ARN=$(aws ssm get-parameter --name /onex-agent/runtime_arn --query Parameter.Value --output text)
ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentRuntimeRole
fill() { sed -e 's/${ACCOUNT_ID}/'"$ACCOUNT_ID"'/g' -e 's/${REGION}/'"$REGION"'/g' \
             -e 's/${KB_BUCKET}/'"$KB_BUCKET"'/g' -e 's/${KNOWLEDGE_BASE_ID}/'"${KB_ID:-}"'/g' "$1"; }
echo "$ACCOUNT_ID $KB_BUCKET $RUNTIME_ID"
```

### Act 1 — The rule gap

1. In the OneX UI (module 02 agent), ask "Kho lạnh Bình Dương báo động nhiệt độ thì phải báo cho ai?". The answer is generic ("trưởng bộ phận phụ trách") or a guess.
2. Show the `## Quy tắc ticket (business rules)` section of `../02-runtime/agent.py`: all the company's rules are about 10 lines of prompt. Point out that any change to them is a code change.

### Act 2 — Rules become documents

**2.1 Create the private, encrypted bucket** (versioning keeps every earlier version of a rule):

```bash
aws s3api create-bucket --bucket "$KB_BUCKET" \
  --create-bucket-configuration LocationConstraint=$REGION
aws s3api put-public-access-block --bucket "$KB_BUCKET" --public-access-block-configuration \
BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-encryption --bucket "$KB_BUCKET" --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
aws s3api put-bucket-versioning --bucket "$KB_BUCKET" --versioning-configuration Status=Enabled
```

**2.2 Upload the rule documents.** Show one file first, for example `knowledge/04-leo-thang/chuoi-lanh.md`.

```bash
aws s3 sync knowledge/ "s3://$KB_BUCKET/" --exclude '*' --include '*.md' --delete
aws s3 ls "s3://$KB_BUCKET/" --recursive | wc -l     # 23
```

**2.3 Create the KB service role `OneXAgentKbRole`.** Bedrock assumes it to read the bucket; it can read nothing else. Managed embeddings need no model permission ([prerequisites](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-prereqs.html), [service role](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-permissions.html)).

```bash
aws iam create-role --role-name OneXAgentKbRole \
  --description "OneX Agent - Bedrock Managed Knowledge Base service role" \
  --assume-role-policy-document "$(fill iam/kb-service-trust-policy.json | jq -c .)"
aws iam put-role-policy --role-name OneXAgentKbRole --policy-name OneXAgentKbS3Read \
  --policy-document "$(fill iam/kb-service-policy.json | jq -c .)"
KB_ROLE_ARN=arn:aws:iam::${ACCOUNT_ID}:role/OneXAgentKbRole
```

**2.4 Create the Managed Knowledge Base.** Wait about 15 seconds after 2.3 for IAM propagation.

Console (good for the audience): **Amazon Bedrock AgentCore → Built-in tools → Knowledge Base → Create Managed Knowledge Base**. Name `onex-agent-kb`; under **Additional configurations** keep embedding model **Managed** and choose the existing role `OneXAgentKbRole`; data source name `onex-rules`, type **Amazon S3**, URI `s3://onex-agent-kb-<account>/`; keep **Default chunking**. Then set `KB_ID` and `DS_ID` from the details page.

CLI ([create a managed knowledge base](https://docs.aws.amazon.com/bedrock/latest/userguide/kb-managed-create.html)):

```bash
KB_ID=$(aws bedrock-agent create-knowledge-base --name onex-agent-kb \
  --description "OneX Agent - Vietnamese ticket rules" \
  --role-arn "$KB_ROLE_ARN" \
  --knowledge-base-configuration '{"type":"MANAGED","managedKnowledgeBaseConfiguration":{"embeddingModelType":"MANAGED"}}' \
  --query knowledgeBase.knowledgeBaseId --output text)
echo "$KB_ID"

aws bedrock-agent get-knowledge-base --knowledge-base-id "$KB_ID" --query knowledgeBase.status   # repeat until ACTIVE

DS_ID=$(aws bedrock-agent create-data-source --knowledge-base-id "$KB_ID" --name onex-rules \
  --data-deletion-policy DELETE \
  --data-source-configuration "$(jq -nc --arg b "$KB_BUCKET" --arg a "$ACCOUNT_ID" '{
    type: "MANAGED_KNOWLEDGE_BASE_CONNECTOR",
    managedKnowledgeBaseConnectorConfiguration: {connectorParameters: {
      type: "S3", version: "1",
      connectionConfiguration: {bucketName: $b, bucketOwnerAccountId: $a},
      filterConfiguration: {inclusionPatterns: [".*\\.md"]}}}}')" \
  --query dataSource.dataSourceId --output text)
echo "$DS_ID"

aws bedrock-agent get-data-source --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
  --query dataSource.status                         # repeat until AVAILABLE (2-5 minutes)
```

**2.5 Sync** (needed after every document change; it is incremental):

```bash
JOB_ID=$(aws bedrock-agent start-ingestion-job --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
  --query ingestionJob.ingestionJobId --output text)
aws bedrock-agent get-ingestion-job --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
  --ingestion-job-id "$JOB_ID" --query 'ingestionJob.[status, statistics]'   # repeat until COMPLETE
```

Expect 23 documents scanned and indexed, 0 failed.

**2.6 Test retrieval directly**, before the agent is involved. Console: open `onex-agent-kb` → **Test knowledge base**, clear **Generate responses**, and query `SLA ticket ưu tiên cao`. CLI:

```bash
aws bedrock-agent-runtime retrieve --knowledge-base-id "$KB_ID" \
  --retrieval-query text="đầu mối leo thang báo động nhiệt độ kho lạnh" \
  --retrieval-configuration '{"managedSearchConfiguration":{"numberOfResults":3}}' \
  --query 'retrievalResults[].[score, location.s3Location.uri]' --output table
```

`04-leo-thang/chuoi-lanh.md` should rank first. The documentation does not state which languages the managed embedding model covers; if Vietnamese results look poor, see Troubleshooting.

### Act 3 — OneX reads the rules

**3.1 Let the Runtime role call `Retrieve` on this KB only:**

```bash
aws iam put-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentKnowledgeBaseAccess \
  --policy-document "$(fill iam/kb-retrieve-policy.json | jq -c .)"
fill iam/kb-retrieve-policy.json | jq '.Statement[0].Resource'   # must end with knowledge-base/<KB_ID>
```

**3.2 Store the KB settings in SSM** (read when a new session's microVM starts):

```bash
aws ssm put-parameter --name /onex-agent/knowledge_base_id --type String --value "$KB_ID" --overwrite
aws ssm put-parameter --name /onex-agent/kb_num_results --type String --value 5 --overwrite

aws ssm get-parameter --name /onex-agent/knowledge_base_id
aws ssm get-parameter --name /onex-agent/kb_num_results
```

**3.3 Build and push the module 03 image** (build context `..`, as in module 02):

```bash
REGISTRY=$ACCOUNT_ID.dkr.ecr.$REGION.amazonaws.com
IMAGE_URI=$REGISTRY/onex-agent:03-$(date -u +%Y%m%d%H%M%S)
aws ecr get-login-password | docker login --username AWS --password-stdin "$REGISTRY"
docker buildx build --platform linux/arm64 --provenance=false -f Dockerfile -t "$IMAGE_URI" --push ..
```

**3.4 Point the Runtime at the new image.** `update-agent-runtime` replaces the configuration, so pass every field again. This creates a new Runtime version; new sessions use it.

```bash
aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$RUNTIME_ID" \
  --description "OneX Agent - module 03 (Knowledge Base)" \
  --agent-runtime-artifact "{\"containerConfiguration\":{\"containerUri\":\"$IMAGE_URI\"}}" \
  --network-configuration '{"networkMode":"PUBLIC"}' \
  --role-arn "$ROLE_ARN" \
  --environment-variables REGION=$REGION

aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$RUNTIME_ID" --query status   # READY
```

**3.5 Ask.** In the OneX UI click **Phiên mới**, then **Kiểm tra kết nối**: module `03-kb`. Ask:

- "Ticket ưu tiên cao có SLA bao lâu, khi nào escalate?" → 4 giờ, with `(Nguồn: 02-uu-tien-sla.md#sla-theo-do-uu-tien)` and `(Nguồn: 04-leo-thang.md#ticket-cao-qua-han)`.
- "Kho lạnh Bình Dương báo động nhiệt độ thì phải báo cho ai?" → Trần Thị Bình and Phạm Thu Hà, `(Nguồn: 04-leo-thang.md#chuoi-lanh)`. Compare with act 1.

### Act 4 — Rules + ticket data

Ask "TK-000001 có cần escalate không? Báo cho ai?". The agent calls `get_ticket` (high, in progress, `isOverdue: true`, cold store) and `retrieve_rules`, then applies the rule to the ticket: escalate now, notify the resolver and the head of the technical department, and treat it as a cold-chain incident. Every rule in the answer has a citation; every ticket fact comes from the tool.

### Act 5 — Change a rule without a redeploy

The cold-store manager changes today. The QA/QC team edits one document:

```bash
sed -i.bak -e 's/Trần Thị Bình (tran.thi.binh@demo.local)/Ngô Thị Lan (ngo.thi.lan@demo.local)/' \
  knowledge/04-leo-thang/chuoi-lanh.md && rm knowledge/04-leo-thang/chuoi-lanh.md.bak
grep -n "Chính:" knowledge/04-leo-thang/chuoi-lanh.md

aws s3 sync knowledge/ "s3://$KB_BUCKET/" --exclude '*' --include '*.md' --delete
JOB_ID=$(aws bedrock-agent start-ingestion-job --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
  --query ingestionJob.ingestionJobId --output text)
aws bedrock-agent get-ingestion-job --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID" \
  --ingestion-job-id "$JOB_ID" --query 'ingestionJob.[status, statistics.numberOfModifiedDocumentsIndexed]'
```

When the job is `COMPLETE` (1 modified document), click **Phiên mới** in the OneX UI (so the earlier answer is not in the conversation) and ask "Kho lạnh Bình Dương báo động nhiệt độ thì phải báo cho ai?" again: the answer now names Ngô Thị Lan. The image, the Runtime version and SSM did not change. The KB is queried on every call, so even the same microVM would see the new rule.

Put the original back after the demo:

```bash
sed -i.bak -e 's/Ngô Thị Lan (ngo.thi.lan@demo.local)/Trần Thị Bình (tran.thi.binh@demo.local)/' \
  knowledge/04-leo-thang/chuoi-lanh.md && rm knowledge/04-leo-thang/chuoi-lanh.md.bak
aws s3 sync knowledge/ "s3://$KB_BUCKET/" --exclude '*' --include '*.md' --delete
aws bedrock-agent start-ingestion-job --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID"
```

Bucket versioning keeps both versions of the file (`aws s3api list-object-versions --bucket "$KB_BUCKET" --prefix 04-leo-thang/chuoi-lanh.md`).

### Act 6 — Grounded, not guessed

1. Ask "Công ty có chính sách thưởng Tết thế nào?". The agent searches, finds nothing relevant and answers "Chưa tìm thấy quy định này trong tài liệu quy tắc" instead of inventing a policy.
2. **Logs.** CloudWatch → `/aws/bedrock-agentcore/runtimes/<runtime-id>-DEFAULT`. The start line shows `knowledge_base_id=<KB_ID> … source={… 'knowledge_base_id': 'ssm' …}`; each lookup logs `🔧 retrieve_rules(query=…)` and `KB returned 3 sections: ['04-leo-thang.md#chuoi-lanh', …]`; each answer logs `Usage … 'kbRetrievals': 1`.

   ```bash
   aws logs filter-log-events --log-group-name "/aws/bedrock-agentcore/runtimes/${RUNTIME_ID}-DEFAULT" \
     --filter-pattern '"KB returned"' --query 'events[].message' --output text | tail -5
   ```

3. **GenAI Observability.** CloudWatch → GenAI Observability → Bedrock AgentCore → `onex_agent` → the act 4 session: the trace shows `get_ticket` and `retrieve_rules` tool spans before the final model call.

## Troubleshooting

| Symptom | Check |
|---|---|
| Answer says "tài liệu quy tắc đang tạm thời không khả dụng" | Start log shows `knowledge_base_id=<not set>`: SSM parameter missing, or the session started before 3.2 (click **Phiên mới**) |
| Log `Knowledge base retrieval failed: AccessDeniedException` | `OneXAgentKnowledgeBaseAccess` missing or has the wrong KB ID (3.1) |
| Log `… ResourceNotFoundException` | `/onex-agent/knowledge_base_id` points to a KB that does not exist in `ap-southeast-1` |
| `create-knowledge-base`: role cannot be assumed | IAM propagation after 2.3 (retry after 15 s), or your identity lacks `iam:PassRole` on `OneXAgentKbRole` |
| Ingestion job `FAILED` or documents failed | `get-ingestion-job … --query ingestionJob.failureReasons`; the KB role must read `s3://onex-agent-kb-<account>/*` |
| Act 5 answer still shows the old contact | The job is not `COMPLETE` yet, or the old answer is still in the conversation (use **Phiên mới**) |
| Vietnamese queries return unrelated sections | The managed embedding model's language coverage is not documented. Create a second KB with `"embeddingModelType":"CUSTOM"`, `embeddingModelArn` `arn:aws:bedrock:ap-southeast-1::foundation-model/cohere.embed-multilingual-v3`, `dimensions` 1024 (available in `ap-southeast-1`; the embedding type cannot be changed later and the managed reranker is not available with it), add `bedrock:InvokeModel` on that model to the KB role, and point `/onex-agent/knowledge_base_id` at it |
| Citation shows `unknown` | The document is not under `<document>/<section>.md` in the bucket |

## Teardown (resources from this module)

These commands delete resources. The Runtime keeps working afterwards; rule questions then get "không khả dụng" until a KB is configured again.

```bash
aws ssm delete-parameters --names /onex-agent/knowledge_base_id /onex-agent/kb_num_results
aws iam delete-role-policy --role-name OneXAgentRuntimeRole --policy-name OneXAgentKnowledgeBaseAccess
aws bedrock-agent delete-data-source --knowledge-base-id "$KB_ID" --data-source-id "$DS_ID"
aws bedrock-agent delete-knowledge-base --knowledge-base-id "$KB_ID"
aws iam delete-role-policy --role-name OneXAgentKbRole --policy-name OneXAgentKbS3Read
aws iam delete-role --role-name OneXAgentKbRole
# versioned bucket: delete every object version, then the bucket
aws s3api delete-objects --bucket "$KB_BUCKET" --delete "$(aws s3api list-object-versions --bucket "$KB_BUCKET" \
  --output json --query '{Objects: [Versions, DeleteMarkers][].{Key: Key, VersionId: VersionId}, Quiet: `true`}')"
aws s3api delete-bucket --bucket "$KB_BUCKET"
```

In a new terminal, recover `KB_ID` and `DS_ID` with:

```bash
KB_ID=$(aws bedrock-agent list-knowledge-bases --query "knowledgeBaseSummaries[?name=='onex-agent-kb'].knowledgeBaseId | [0]" --output text)
DS_ID=$(aws bedrock-agent list-data-sources --knowledge-base-id "$KB_ID" --query "dataSourceSummaries[?name=='onex-rules'].dataSourceId | [0]" --output text)
```

Next: Module 04 — Gateway (not refactored yet; see [PLAN.md](../PLAN.md)). The real Ticket API replaces `tickets.py`; `retrieve_rules` stays.
