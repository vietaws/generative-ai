# 15-minute end-to-end demo: AWS Quick ticket triage

Use this script to show how a person stays in control while AWS Quick triages the existing Ticket_System demo tickets.

> **Status:** this is a presenter script, not a test report. It describes actions to perform and results to expect. No AWS deployment, Quick console action, flow run, routine run, agent chat, or Web_App check was performed while writing it. No live console or AWS verification is claimed. Do not mark checkpoints 14–18 as passed until they are actually run and recorded.

## Demo story and safety rules

The story is:

1. **Phase 1:** Quick reads one ticket and proposes a category, status, Vietnamese resolution note, and AI suggestion. The reviewer edits the proposal and approves it; only those approved values are written.
2. **Phase 2:** a previously prepared scheduled or manual routine run has triaged a batch of open tickets. Its results are waiting in Mission Control, so the live audience does not wait for a schedule or for up to ten serial AI proposals.
3. **Phase 3:** **Ticket Triage Assistant** reads ticket evidence through **Ticket API**, consults **Ticket Resolution Rules**, and cites the rule used. It still asks for approval before any write.
4. **Result:** the Web_App shows the approved resolution and the read-only **Gợi ý AI** field. A denied routine ticket is still unchanged.

Use **demo or seed data only**. The Ticket API and its data store are in **ap-southeast-1**. If the Quick account is in another Region, ticket content is processed there; see the [data-region warning](01-connector.md#6-data-region-warning). Never use real customer, employee, production, or sensitive personal data. Never display the Quick client secret, tokens, passwords, or a secret-bearing terminal during the demo.

### Names used below

| Artifact | Exact name |
|---|---|
| Ticket_Connector | **Ticket API** |
| Triage_Flow | **Ticket Triage** |
| Triage_Routine | **Ticket Triage - Daily Open Tickets** (or the team's agreed name) |
| Rules_Space | **Ticket Resolution Rules** |
| Triage_Agent | **Ticket Triage Assistant** |
| Proposal step | **Propose category and resolution** |

The connector has only `listTickets`, `getTicket`, and `updateTicket`. `updateTicket` is the only write and must always require a person's approval; Smart Approvals must not bypass it.

## Timing

The live portion is exactly **15 minutes**. Preparation is done before the timer starts and is not a live setup or deployment demonstration.

| Time | Duration | Segment | Outcome |
|---|---:|---|---|
| 00:00–01:00 | 1:00 | Opening and safety boundary | Audience knows that AI proposes and a person approves |
| 01:00–02:30 | 1:30 | Setup checks | Confirm the prepared resources and evidence are ready |
| 02:30–07:30 | 5:00 | Phase 1: live manual triage | Edit and approve one proposal; see one write |
| 07:30–10:00 | 2:30 | Phase 2: prepared routine results | Inspect Mission Control and an unchanged denied ticket |
| 10:00–13:00 | 3:00 | Phase 3: agent chat with Rules_Space | See ticket evidence, a rule citation, and another approval barrier |
| 13:00–14:30 | 1:30 | Web_App result | Show **Gợi ý AI** and compare the denied ticket with its baseline |
| 14:30–15:00 | 0:30 | Recap | Restate the human-control and data-safety boundaries |
| **Total** | **15:00** | | |

Keep the approved Phase 1 ticket and the prepared Phase 2 tickets distinct so one phase does not change the evidence for another.

## Before the demo: prepare, do not improvise (outside the 15 minutes)

Complete the detailed setup in the four runbooks first:

- [01-connector.md](01-connector.md): build/import the connector, register the Quick redirect URL, complete per-user sign-in, share it, and set `updateTicket` to **Always ask**.
- [02-flow-manual.md](02-flow-manual.md): create, test, and publish **Ticket Triage** with the editable approval form.
- [03-routine.md](03-routine.md): apply batch mode, republish, create the routine, and set `updateTicket` to require approval under **Uses**.
- [04-space-and-agent.md](04-space-and-agent.md): upload all four rule files to **Ticket Resolution Rules**, attach the Space to the flow's proposal step, and test/publish **Ticket Triage Assistant**.

Then prepare the live evidence:

1. **Prepare disposable seed tickets.** Use the Web_App or the read-only connector actions to record the real ticket IDs and complete baselines. Do not infer a title or category from its numeric ID: seed IDs and creation times do not guarantee an ordering or category.
2. **Choose one straightforward ticket for Phase 1** (`DEMO-MANUAL`). A useful seed shape is **“Hiệu chuẩn máy đo độ ẩm cho gạo ST25”**, whose description asks for calibration and the measurement log. The expected category for that example is `device`; the ticket must actually contain that evidence.
3. **Choose a different ticket for the Phase 3 chat** (`DEMO-AGENT`). Reuse neither an approved nor a denied routine ticket. A straightforward device or business example from the seed data keeps the rule citation easy to explain.
4. **Prepare the routine result in advance.** With the routine owner's connector sign-in valid, trigger the routine once before the demo, or use an earlier scheduled run. Leave `ticketId` empty and use the owner's real email for `reviewerEmail`. Ensure at least three open tickets are available so the batch can demonstrate two approvals and one denial. Wait for the batch to propose tickets and:
   - approve exactly two disposable tickets, recording their IDs as `DEMO-ROUTINE-APPROVED-A` and `DEMO-ROUTINE-APPROVED-B`;
   - deny every later request, recording one denied ticket as `DEMO-ROUTINE-DENIED`;
   - let the run finish, and save its Mission Control location/run identifier for quick navigation.
5. **Capture evidence for the routine.** Before that run, record the baseline of each expected batch ticket: `ticketId`, `status`, `category`, `resolver`, `resolverNote`, `aiSuggestion`, and `updatedAt`. Afterward, retain the before/after values for `DEMO-ROUTINE-DENIED` and the two approved IDs. If at least 11 tickets were open, also record one ID beyond the first ten; it must be absent from the batch.
6. **Open and arrange the tabs/windows:** Web_App, the **Ticket Triage** run page, the prepared Mission Control run, **Ticket Triage Assistant**, and a local note containing the run-sheet values below. Do not put secrets or real personal data in that note.
7. **Rehearse once.** Confirm that the flow, Space-backed flow, routine, and agent are the published versions and that all four Space files are **Ready**. Sign-in is per user, and a routine uses its owner's connector sign-in. Re-authenticate before the demo if needed.

The routine can therefore be shown from a **prior scheduled or manual run**. Do not trigger a fresh batch during the timed demo and wait for its proposals. If the prepared run is unavailable, say that Phase 2 is not ready and use [03-routine.md](03-routine.md) to prepare it; do not present invented results as a successful run.

### Seed-data run sheet

Replace every placeholder with a real, disposable seed ticket ID during preparation. The titles below are examples from `scripts/seed/templates.vi.json`, not claims about which ID a random seed run assigned.

| Placeholder | Safe example to find in the seed data | What to record before going live |
|---|---|---|
| `DEMO-MANUAL` | `Hiệu chuẩn máy đo độ ẩm cho gạo ST25`; category should be `device` from the evidence | Full baseline, expected category/status, reviewer email |
| `DEMO-ROUTINE-APPROVED-A` | First ticket actually returned in the prepared open batch | Baseline and approved form values |
| `DEMO-ROUTINE-APPROVED-B` | Second ticket actually returned in the prepared open batch | Baseline and approved form values |
| `DEMO-ROUTINE-DENIED` | A later ticket in that same batch that was denied | Full baseline and post-run snapshot; no write |
| `DEMO-AGENT` | A different straightforward seed ticket, for example `Cấp nhiệt kế cầm tay cho kho gạo ST25` | Full baseline and a valid rule section to look for |

Use the presenter's actual demo email for `reviewerEmail`. Do not copy an email from ticket text, invent an address, or use a real employee's address. The seed people use fake `@demo.local` addresses.

## 00:00–01:00 — Opening and safety boundary

**Action:** show the Web_App list and the Quick window side by side. Do not open any secret-bearing page.

**Narration:**

> “The AI does the repetitive reading and drafting, but it cannot silently change a ticket. Each write pauses with the exact payload. A reviewer can edit it, approve it, or deny it. Today we will see one manual approval, results prepared by a routine, and a chat agent grounded in written rules.”

**Expected result:** the audience can identify the three phases and the existing Web_App. All visible tickets are seed/demo data.

## 01:00–02:30 — Setup checks

Perform these as quick confirmation checks, not as a live installation. Point to the prepared artifacts and say that the detailed runbooks contain the setup and troubleshooting procedures.

| Check | Expected ready state |
|---|---|
| Web_App | Signed in; the list loads; the prepared IDs can be found. An empty `aiSuggestion` would show **Chưa có gợi ý**. |
| **Ticket API** connector | Signed in for the presenter; actions are only `listTickets`, `getTicket`, `updateTicket`; no create/delete action; `updateTicket` is **Always ask**. |
| **Ticket Triage** flow | Published version has `getTicket`, **Propose category and resolution**, and the editable `updateTicket` approval. Batch mode and the Space are present for Phases 2 and 3. |
| Prepared routine run | Mission Control opens the saved prior run; the routine owner's sign-in is valid; **Uses** requires approval for every `updateTicket`. |
| **Ticket Triage Assistant** | Published; capabilities are only **Ticket Resolution Rules** and **Ticket API**; web search is off. |
| Evidence | Real IDs and baseline snapshots are in the run sheet, including the denied routine ticket. |

**Narration:**

> “The connector, flow, routine, Space, and agent were configured beforehand. The detailed runbooks are the source for setup and recovery; I will not deploy or reveal credentials during this walkthrough.”

If a check fails, do not weaken a permission or improvise a result. Use the troubleshooting links in the relevant runbook and record the check as not ready.

## 02:30–07:30 — Phase 1: live manual triage and approve-with-edit

### 02:30–03:15 — Start one ticket

**Action:**

1. Open **Ticket Triage** and choose **Run**.
2. Enter `ticketId = <DEMO-MANUAL>` and the real demo address for `reviewerEmail`.
3. Start the run and show the steps as they execute.

**Expected result:**

- The single-ticket path calls `getTicket`; it does not call `listTickets`.
- The retrieved ticket matches the selected baseline.
- The proposal step uses only that ticket and its built-in guide. Phase 1 does not cite a Space file.

### 03:15–04:15 — Inspect the proposal

**Action:** point to the category, status, resolver, Vietnamese note, and AI suggestion before opening or while reviewing the **Needs input** form.

**Expected result for the calibration example:**

- `category` is `device`; `status` is not `open`. It should be `in-progress` unless the ticket itself contains enough evidence for a supported standard resolution.
- `resolver` exactly matches `reviewerEmail`.
- `resolverNote` is actionable Vietnamese, at most 2000 characters, and describes proposed work as proposed rather than completed.
- `aiSuggestion` is English, at most 4000 characters, and exactly three lines:

  ```text
  Category: device (was <stored-category>) | Confidence: high|medium|low
  Reasoning: <one to three evidence-based sentences>
  Rule: built-in guide
  ```

The actual wording and confidence can differ. Check the evidence and limits rather than requiring a word-for-word generated response.

### 04:15–05:00 — Make the approve-with-edit moment visible

**Action:**

1. At the editable **Needs input** form, show all five fields: **Status**, **Category**, **Resolver email**, **Resolution note (Vietnamese)**, and **AI suggestion**.
2. Append this unique, harmless marker to `resolverNote`:

   ```text
   [DEMO-EDIT-01: kiểm tra nhật ký đo trước khi bàn giao.]
   ```

3. If another field needs correction, edit it now and keep the whole proposal consistent. In particular, the `Category:` line in `aiSuggestion` must describe the final category and retain the stored category after `was`.
4. Say what will happen before approving.

**Narration:**

> “I am not approving the model’s original wording. I am approving this exact edited payload. The marker will let us prove which version reached the ticket.”

### 05:00–06:00 — Approve once

**Action:** choose **Approve** once. Do not approve any other ticket in this step.

**Expected result:**

- Exactly one `updateTicket` call follows for `<DEMO-MANUAL>`.
- It returns HTTP 200.
- The stored values match the approved form, including `[DEMO-EDIT-01: ...]` in `resolverNote`.
- Immutable content such as title, description, priority, creator, and creation time has not changed.

### 06:00–07:30 — Show the write boundary

**Action:** open the run details and point to the proposal, approval, and single write. Then state the no-write paths covered by the Phase 1 runbook.

**Narration:**

> “Approval is attached to this ticket and this payload. It is not permission for a later write. A denial would send no PATCH at all, and a missing ticket would stop after the read. Neither path creates a replacement ticket.”

**Expected result:** there is no second update, no create/delete action, and no automatic follow-up write. The Web_App verification is reserved for the timed result segment.

## 07:30–10:00 — Phase 2: Mission Control routine results

**Action:** open the saved Mission Control run prepared before the timer. Make clear that it came from an earlier scheduled or manual routine run; do not start a new routine now.

### 07:30–08:15 — Show the batch shape

**Expected result:**

- The run used the published **Ticket Triage** flow in batch mode with an empty `ticketId`.
- `listTickets` appears once with `status=open` and `limit=10`.
- At most ten returned tickets were processed serially, one at a time, in returned order.
- The run details contain the sequence of per-ticket **Needs input** approval requests. During the run, at most one request is pending at a time, not ten parallel writes.

**Narration:**

> “The schedule did the waiting before this demo. The routine prepares proposals, but it does not approve them. Every ticket has its own decision.”

### 08:15–09:00 — Show two approvals and one denial

**Action:** locate `DEMO-ROUTINE-APPROVED-A`, `DEMO-ROUTINE-APPROVED-B`, and `DEMO-ROUTINE-DENIED` in the run details.

**Expected result:**

- Each approved ticket has exactly one `updateTicket` call with its approved form values.
- The denied ticket has **no** `updateTicket` call. Denial is not a write followed by a rollback.
- The run summary distinguishes approved/updated tickets from denied or unprocessed tickets. No previous approval carried over to another ticket.

### 09:00–10:00 — Prove the unapproved ticket stayed unchanged

**Action:** show the saved baseline and post-run snapshot for `<DEMO-ROUTINE-DENIED>`. Open a fresh read of that ticket with `getTicket` or the Web_App if it is already available.

**Expected result:** all baseline values still match, including:

- `status` remains `open`;
- `category`, `resolver`, `resolverNote`, and `aiSuggestion` are unchanged;
- `updatedAt` is unchanged.

If its `aiSuggestion` was empty, the Web_App shows **Chưa có gợi ý**. If an eleventh ticket was open, it was outside the `limit=10` batch and is also unchanged.

**Narration:**

> “Two tickets changed because a person approved exactly two writes. This ticket was denied, so there was no write, no retry, and no substitute update.”

## 10:00–13:00 — Phase 3: agent chat with Rules_Space

### 10:00–10:30 — Establish the agent's sources

**Action:** open **Ticket Triage Assistant** in a fresh chat. Briefly point to its configured capabilities: **Ticket Resolution Rules** and **Ticket API**, with web search off.

**Narration:**

> “The agent gets ticket facts from the API and policy from the Space. It should not answer from memory or invent a rule citation.”

### 10:30–12:00 — Ask for a grounded triage proposal

**Action:** enter:

```text
Triage <DEMO-AGENT>
```

Wait for the actual response and inspect its action calls and proposal.

**Expected result:**

- The agent calls `getTicket` for `<DEMO-AGENT>` and consults **Ticket Resolution Rules**.
- It proposes only `status`, `category`, `resolver`, a Vietnamese `resolverNote` of at most 2000 characters, and an English `aiSuggestion` of at most 4000 characters.
- `aiSuggestion` still has exactly three lines, but the last line is now a real Space citation:

  ```text
  Category: <value> (was <old>) | Confidence: high|medium|low
  Reasoning: <one to three evidence-based sentences>
  Rule: <file#section>
  ```

- For a calibration ticket, a valid citation could be `03-resolution-playbook.md#device` or `01-category-guide.md#device` when that section genuinely supports the proposal. For an overdue assessment, `02-priority-sla-rules.md#overdue-rule` is a valid example. Do not require an exact citation if another real section is the more direct support.
- The agent shows the ticket ID and complete proposed values and asks **“Approve this update?”** before any `updateTicket` call.

### 12:00–13:00 — Deny the chat proposal

**Action:** choose or answer **Deny** rather than approving. This keeps the agent chat as a second no-write demonstration.

**Expected result:**

- No `updateTicket` call or substitute write occurs.
- The agent reports that the ticket is unchanged.
- A later fresh read of `<DEMO-AGENT>` still matches its baseline. In particular, its `updatedAt` has not changed.

**Narration:**

> “The same rule applies in chat: a fluent suggestion is not an approved change. One approval covers only the exact proposal shown; a new or edited proposal would need a fresh approval.”

If the chat response is slow, preserve the 15-minute timing by shortening the discussion, not by approving a write to “finish” it. The core Phase 3 evidence is the ticket read, Space-grounded proposal, valid citation, and approval barrier.

## 13:00–14:30 — Result in Web_App, including “Gợi ý AI”

### 13:00–13:45 — Show the approved Phase 1 result

**Action:**

1. Return to the Web_App and refresh the list.
2. Search for or open `<DEMO-MANUAL>`.
3. Point to **Danh mục**, **Trạng thái**, **Người xử lý**, **Ghi chú xử lý**, and **Gợi ý AI**.

**Expected result:**

- The category and status match the approved form; for the example, the category label is **Yêu cầu thiết bị** (`device`).
- **Ghi chú xử lý** contains the edited marker `[DEMO-EDIT-01: ...]`.
- **Gợi ý AI** shows the approved three-line suggestion, ending with `Rule: built-in guide` for this Phase 1 ticket.
- The suggestion is read-only text, not an editor and not rendered HTML. The Web_App's own PATCH requests do not send `category` or `aiSuggestion`.

### 13:45–14:30 — Contrast with the denied routine ticket

**Action:** open `<DEMO-ROUTINE-DENIED>` and compare it with the saved baseline shown in Phase 2.

**Expected result:** its status is still **Mở** (`open`), the mutable values and **Cập nhật lần cuối** (`updatedAt`) match the baseline, and no approval marker appears. An empty suggestion remains **Chưa có gợi ý**.

**Narration:**

> “The Web_App is showing a real approved write and a real non-write. The denied proposal did not leak into the ticket.”

## 14:30–15:00 — Recap

**Narration:**

> “Phase 1 gives one reviewer an editable approval. Phase 2 prepares a serial batch in advance, but each write still needs its own approval. Phase 3 adds written rules and traceable citations without removing that control. Only approved values reached the Ticket API, and the Web_App makes the stored AI suggestion visible as read-only text.”

Close by repeating that the demo used seed data only. If the Quick account is outside ap-southeast-1, remind the audience that the ticket content was processed in the Quick account's Region.

## Recovery during the demo

Do not troubleshoot through a live ticket write. Use the detailed procedures and preserve the evidence.

| Symptom | Where to go | Safe demo behavior |
|---|---|---|
| `redirect_mismatch`, HTTP 401, expired connector sign-in, or OpenAPI import/validation error | [01-connector.md, section 8](01-connector.md#8-troubleshooting) | Stop the affected action; do not print tokens/secrets or disable authorization. |
| Flow does not pause, the form is not editable, agent validation fails, or a denied ticket changes | [02-flow-manual.md, section 6](02-flow-manual.md#6-basic-troubleshooting) | Stop writes and inspect the run. Restore **Always ask** and the required approval step; never treat a denial as a rollback. |
| Routine owner's sign-in expired, `listTickets` fails, no prepared run exists, or batch behavior differs | [03-routine.md, sections 5–6](03-routine.md#5-owner-connector-sign-in-expiry-and-re-connect) | Do not wait for an improvised live batch or claim a result. Renew the owner's sign-in and prepare a new run later. |
| Space is unavailable, citation is invalid/stale, agent uses the wrong source, or `updateTicket` runs without approval | [04-space-and-agent.md, section 9](04-space-and-agent.md#9-troubleshooting) | Stop the test and do not publish. Check **Ready** files, capabilities, citations, and approval settings. |

If any result differs from the expected result, report the actual behavior and mark the check unverified or failed. A fluent response or a successful run label is not evidence that the ticket data and no-write checks passed.

## Optional follow-up, outside the 15-minute script

Use these only in a longer Q&A session, with the same seed-data and approval rules:

- Ask **Ticket Triage Assistant**: `Which high-priority tickets are overdue?`. Expect `listTickets` coverage of `open` and `in-progress`, filtering on returned `priority = high` and `isOverdue = true`, and no `done` ticket presented as overdue. Mention the query limit if the result is not a complete inventory.
- Ask `Summarize open device tickets`; check that the answer matches `listTickets` evidence and states its limit.
- Run the not-found path with an unused ID such as `TK-999999`. Expect `Ticket TK-999999 was not found.` and no agent proposal, update, or replacement ticket.
- Use the reversible rule-change test in [04-space-and-agent.md, section 7](04-space-and-agent.md#7-rule-change-test-edit-re-upload-observe-restore). Remove the temporary marker and restore the Space upload afterward.

## Source alignment and Requirement 13.4 coverage

This script uses the following contracts from the runbooks and prompts:

| Source | Consistency applied here |
|---|---|
| [01-connector.md](01-connector.md) | Exact connector actions, per-user sign-in, owner routine sign-in, **Always ask**, data-Region warning, and no secret display |
| [02-flow-manual.md](02-flow-manual.md), [flow-create.md](../prompts/flow-create.md), [flow-agent-step.md](../prompts/flow-agent-step.md) | `getTicket` single-ticket path, five editable fields, Vietnamese note, English three-line suggestion, `Rule: built-in guide`, one approved write, denial and 404 no-write paths |
| [03-routine.md](03-routine.md), [flow-batch-mode.md](../prompts/flow-batch-mode.md) | Empty `ticketId`, one `status=open&limit=10` list call, serial processing, per-ticket **Needs input**, routine owner sign-in, and unchanged unapproved tickets |
| [04-space-and-agent.md](04-space-and-agent.md), [flow-use-space.md](../prompts/flow-use-space.md), [agent-instructions.md](../prompts/agent-instructions.md) | Space and connector capabilities, web search off, ticket reads through the API, real `file#section` citations, and approval before every `updateTicket` |

**Requirement 13.4 validation:** this file supplies the **end-to-end demo-script portion** of Requirement 13.4: a 15-minute, timed walkthrough covering setup checks, all three phases, the Web_App result, approve-with-edit, and denied/unapproved tickets remaining unchanged. It also links to the setup and troubleshooting runbooks.

Requirement 13.4 as a whole is **not fully verified by this file alone**. `quick/README.md` must still provide the architecture, prerequisites (Quick Enterprise, Author role or higher, any Region), and run order required by the same criterion; that work belongs to task 13.1. No live Quick console or AWS checkpoint is marked complete here.