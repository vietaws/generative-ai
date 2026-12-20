# Phase 1: Manual Ticket Triage flow

This runbook creates, tests, and publishes the **Ticket Triage** flow (`Triage_Flow`). The flow reads one ticket, asks an agent for a triage proposal, and pauses at **Needs input** so a reviewer can edit and approve the `updateTicket` form or deny it. Only an approved form is written.

> **Console status:** these instructions follow `quick/prompts/flow-create.md`, `quick/prompts/flow-agent-step.md`, and the official AWS Quick documentation listed at the end. The console procedures and test cases have **not** been run in the demo Quick account. Run them at checkpoint 15 and record the actual results; do not treat the expected results below as completed verification.

## 1. What the flow must do

```text
Inputs: ticketId, reviewerEmail
        |
        v
getTicket (Ticket API)
        |
        +-- HTTP 404 --> report "Ticket <ticketId> was not found." --> stop
        |
        +-- any other read error --> report the error --> stop
        |
        v
Propose category and resolution (agent)
  category, status, resolver, resolverNote, aiSuggestion
        |
        v
updateTicket review form -- Needs input
        |
        +-- Deny --> "Triage denied; ticket unchanged." --> no API write
        |
        +-- Approve, possibly after edits
              --> one PATCH with the approved values
              --> verify the result in the Web_App
```

The important write boundary is the **Step 3 `updateTicket` action**. The agent step proposes values but must not call `updateTicket`. There is no create or delete action in this flow.

## 2. Prerequisites

Before creating the flow:

- Complete [01-connector.md](01-connector.md): the **Ticket API** connector exists, is shared with the flow users, and exposes only `listTickets`, `getTicket`, and `updateTicket`.
- Set `updateTicket` to **Always ask** at connector-owner level. Do not allow Smart Approvals or a user preference to bypass that approval.
- Sign in to the connector as the user who will run the flow. Each user has a separate connector sign-in; sharing the connector does not share tokens.
- Use a Quick account with permission to create and publish flows, and be the flow owner when editing or publishing.
- Have the Web_App open and signed in so you can verify approved writes. Use only demo or seed ticket data.
- Choose test tickets and record their complete current values before each test. The read-only **Test action APIs** page for `getTicket`, described in [01-connector.md](01-connector.md), is suitable for capturing a baseline.

For the category-correction test, choose a ticket whose stored category is clearly wrong under the built-in guide in `quick/prompts/flow-agent-step.md`. For example, a request to grant an ERP role stored as `technical` should normally be `account`; a request to calibrate a handheld thermometer stored as `technical` should normally be `device`. Base the expected category on the actual ticket text, not on these examples alone.

## 3. Create the flow from the two prompts

The prompt files are repository artifacts, not files that Quick can read automatically. Open each file locally and paste its complete contents into the indicated Quick chat or settings field.

### 3.1 Start the flow in chat

1. In AWS Quick, open **Customize → Flows** and start a new flow in chat.
2. Name it **Ticket Triage**.
3. Paste the complete contents of `quick/prompts/flow-create.md` into the creation chat.
4. Let Quick build the draft, then compare the resulting flowchart with the steps below. Changes are saved to your draft; they do not change a published version until you publish.

If Quick does not produce the required behavior from the first prompt, open the flow, choose **Edit**, and describe the specific correction in chat. You can also select a step and use **Step settings** for the agent settings described below. The official editing guide distinguishes chat-based changes from settings that can be edited directly.

### 3.2 Check the flow inputs

Configure exactly these Phase 1 inputs:

| Input | Use |
|---|---|
| `ticketId` | Required for Phase 1. The ID to read, for example `TK-000042`. |
| `reviewerEmail` | The reviewer's email address. Step 2 copies it unchanged to `resolver`, and the reviewer can edit that field before approval. |

Use a real email address for `reviewerEmail` in each run. It is an input, not a value inferred from the ticket or access token.

### 3.3 Configure Step 1: `getTicket`

1. Add the **Ticket API** connector action `getTicket`.
2. Pass the `ticketId` flow input to the action's ticket ID (`id`) parameter.
3. Configure the 404 path to report exactly:

   ```text
   Ticket <ticketId> was not found.
   ```

   Substitute the actual input value in the message. For the required not-found test, the message is `Ticket TK-999999 was not found.`
4. On HTTP 404, end the flow immediately. Do not continue to the agent or update step, call `updateTicket`, retry a write, or create a replacement ticket.
5. On any other read failure, stop without writing and report the read failure.
6. On success, pass the complete returned ticket, including its current `category`, to Step 2.

The Ticket API returns HTTP 404 with `{"error":"NOT_FOUND"}` when the ID does not exist. A 404 is a completed read attempt with a not-found result, not permission to write a new ticket.

### 3.4 Configure Step 2: **Propose category and resolution**

1. Add one agent step named **Propose category and resolution**.
2. Give it the complete ticket from Step 1 and the `reviewerEmail` flow input.
3. Open **Step settings → Instructions** and paste the complete contents of `quick/prompts/flow-agent-step.md`. Do not replace it with only the short output summary; the file contains the built-in category guide, evidence rules, output format, and validation rules.
4. On **Capabilities**, add only the **Ticket API** connector as a specific capability. Set Spaces and other knowledge sources to **None**, and do not enable web search or browser automation. Phase 1 uses the built-in guide, not a Space.
5. Do not add an `updateTicket` action to this agent step. Only Step 3 may perform the write, and only after approval.

The five values passed to Step 3 are:

| Output | Required value |
|---|---|
| `category` | Exactly one of `technical`, `business`, `account`, `leave`, `device`. |
| `status` | `done` only for a supported known standard fix; otherwise `in-progress`. Never `open`. |
| `resolver` | The `reviewerEmail` input, unchanged. |
| `resolverNote` | A non-empty, actionable Vietnamese note of at most 2000 characters. Recommendations must not be presented as work already completed. |
| `aiSuggestion` | English text of at most 4000 characters, in exactly the three-line format below. |

The `aiSuggestion` value must be:

```text
Category: <value> (was <old>) | Confidence: high|medium|low
Reasoning: <one to three evidence-based English sentences>
Rule: built-in guide
```

`<value>` is the proposed category. `<old>` is the category returned by `getTicket`, even when the proposal corrects it. In Phase 1 the last line is exactly `Rule: built-in guide`.

On **Step settings → Validations**, add these rules:

1. `category` is one of `technical`, `business`, `account`, `leave`, or `device`.
2. `status` is `done` or `in-progress`, and `done` meets the known-standard-fix rule.
3. `resolver` exactly matches `reviewerEmail`.
4. `resolverNote` is non-empty Vietnamese text and contains at most 2000 characters.
5. `aiSuggestion` is English, at most 4000 characters, has exactly the three required lines, uses the stored category as `<old>`, has valid confidence, contains one to three reasoning sentences, and ends with `Rule: built-in guide`.
6. Every factual statement is supported by the retrieved ticket; unsupported claims are removed or qualified.

Set **Max retries** to **2**. Leave **Continue if validations fail** off. If the output is still invalid after the retries, the agent step must fail and Step 3 must not run.

### 3.5 Configure Step 3: editable `updateTicket` with approval

1. Add the **Ticket API** connector action `updateTicket` for the same `ticketId`.
2. Populate all five editable fields from Step 2:

   | `updateTicket` field | Form value |
   |---|---|
   | **Status** / `status` | Step 2 recommended `status` |
   | **Category** / `category` | Step 2 proposed `category` |
   | **Resolver email** / `resolver` | `reviewerEmail` |
   | **Resolution note (Vietnamese)** / `resolverNote` | Step 2 Vietnamese note |
   | **AI suggestion** / `aiSuggestion` | Step 2 three-line suggestion |

3. Before the action runs, pause with **Needs input** and display the complete `updateTicket` form. The reviewer must be able to edit every field before approving.
4. Require explicit approval. Do not auto-approve the action or allow Smart Approvals to bypass the pause. The connector-owner **Always ask** setting is required in addition to this flow configuration.
5. On approval, call `updateTicket` exactly once with the approved, possibly edited values.
6. On denial, do not call `updateTicket`, do not retry or perform an alternative write, and report:

   ```text
   Triage denied; ticket unchanged.
   ```

A **Needs input** pause for connector sign-in is not a substitute for the later write approval. After signing in, continue until the editable `updateTicket` review form appears.

### 3.6 Review the draft

Select each step on the flowchart and check its summary and **Step settings**:

- Step 1 is `getTicket`, with the 404 stop path.
- Step 2 has the full agent-step prompt, only **Ticket API** as a connector capability, no Space or web search, six validations, and **Max retries = 2**.
- Step 3 is `updateTicket` for the same ID, with all five mappings and explicit **Needs input** approval.
- There are no `listTickets`, create, delete, or additional write actions in Phase 1.
- A validation failure, denial, or not-found result cannot fall through to an update.

## 4. Run the four tests

Run the **draft** from its flow page: choose **Run**, enter the inputs, and choose **Start**. The run uses the signed-in user's access. Open **Activity** afterward to inspect each step and its action inputs and outputs.

Record actual results separately. The following are test procedures and expected outcomes, not evidence that the tests have already passed.

### Test 1: Approve with an edited note

**Purpose:** prove that the reviewer can edit the proposal and that only the approved values are stored.

**Preconditions:**

- Choose an existing ticket with enough information for a proposal. Record its ID and complete baseline with `getTicket`.
- Use a valid `reviewerEmail`.
- Keep the Web_App detail view available for verification.

**Steps:**

1. Run the flow with the chosen `ticketId` and `reviewerEmail`.
2. Wait for the `updateTicket` **Needs input** form. Confirm that all five fields are populated and editable.
3. Check the proposal against the ticket. In particular, confirm that `resolver` equals `reviewerEmail`, `resolverNote` is Vietnamese, and `aiSuggestion` has the three required lines with `Rule: built-in guide`.
4. Edit `resolverNote` by adding a short, unique Vietnamese test phrase. If you change any other field, make the related proposal consistent; for example, a manually changed category must also be reflected in the `aiSuggestion` category line.
5. Approve the form.

**Expected result:**

- The flow calls `updateTicket` once and receives HTTP 200 with the updated ticket.
- The stored `resolverNote` contains the edited test phrase, not merely the original agent text.
- `resolver` is the supplied `reviewerEmail`; `status`, `category`, and `aiSuggestion` match the approved form.
- Immutable ticket content such as title, description, priority, creator, and creation time is unchanged.
- In the Web_App, refresh and reopen the ticket. **Ghi chú xử lý** shows the edited note and **Gợi ý AI** shows the approved three-line suggestion as read-only text. If `aiSuggestion` were empty, the placeholder would instead be **Chưa có gợi ý**.

### Test 2: Deny the write

**Purpose:** prove that denial, including denial after editing the review form, leaves the ticket unchanged.

**Preconditions:**

- Choose an existing ticket and capture its complete baseline immediately before the run.
- Note at least `category`, `status`, `resolver`, `resolverNote`, `aiSuggestion`, and `updatedAt`.

**Steps:**

1. Run the flow with a valid ticket ID and `reviewerEmail`.
2. At the editable `updateTicket` **Needs input** form, change a field to an obvious temporary test value.
3. Choose **Deny** rather than approving.

**Expected result:**

- The denial path reports `Triage denied; ticket unchanged.`
- The run details contain no `updateTicket` API call. There is no retry, alternative write, or create action.
- A fresh `getTicket` response matches the baseline, including `updatedAt`; the temporary test value is absent.
- Refresh and reopen the ticket in the Web_App. All displayed values are unchanged. In particular, a previously empty **Gợi ý AI** field still shows **Chưa có gợi ý**.

Denial means the write was not sent. It does not mean a write was sent and then rolled back.

### Test 3: Not found (`TK-999999`)

**Purpose:** prove that a 404 stops the flow before proposal or update.

**Steps:**

1. Run the flow with `ticketId = TK-999999` and a valid `reviewerEmail`.
2. Observe the result and inspect the run details in **Activity**.

**Expected result:**

- `getTicket` returns HTTP 404 / `NOT_FOUND`.
- The flow reports `Ticket TK-999999 was not found.`
- The flow ends immediately: there is no agent proposal, no `updateTicket` **Needs input** form, and no `updateTicket` call.
- No substitute ticket is created and no existing ticket is changed. There is no ticket `TK-999999` to open in the Web_App.

The 404 branch is a successful test only when the write is absent. Seeing a not-found message after an attempted update is not sufficient.

### Test 4: Correct a wrong category

**Purpose:** prove that triage can correct the mutable `category` field while preserving the original value in `aiSuggestion`.

**Preconditions:**

- Choose a ticket whose stored category is wrong but whose correct category is clear from the built-in guide. Record its baseline `category` and complete ticket.
- Decide the expected category before running the flow.

**Steps:**

1. Run the flow with the chosen ticket and a valid `reviewerEmail`.
2. At **Needs input**, verify that the proposed **Category** differs from the stored category and matches your expected category.
3. If the proposal is wrong, edit **Category** to the correct enum value. Also update the `aiSuggestion` category line so it describes the final category and still records the original stored category after `was`.
4. Approve the form and note the approved category.

**Expected result:**

- HTTP 200 returns the updated ticket with the approved category.
- The `aiSuggestion` category line has the form `Category: <approved> (was <original>) ...`; `<original>` matches the pre-test stored category.
- Other approved fields match the form, and immutable ticket data is unchanged.
- In the Web_App, refresh and reopen the ticket. **Danh mục** shows the corrected Vietnamese label:

  | API value | Web_App label |
  |---|---|
  | `technical` | Kỹ thuật |
  | `business` | Kinh doanh |
  | `account` | Tài khoản |
  | `leave` | Nghỉ phép |
  | `device` | Yêu cầu thiết bị |

- **Gợi ý AI** shows the approved suggestion and retains the original category in its `was` value.

### Approval and no-write summary

| Path | Is `updateTicket` called? | Required ticket result |
|---|---|---|
| Reviewer edits and approves | Yes, exactly once, with the approved form values | Approved fields change; verify HTTP 200 and the Web_App |
| Reviewer edits but denies | No | Entire ticket remains unchanged; no rollback is needed |
| `getTicket` returns 404 | No | Flow stops with not-found; no ticket is created or changed |
| Agent validation still fails after two retries | No | Agent step fails; ticket remains unchanged |
| Any other `getTicket` error | No | Flow stops with a read error; ticket remains unchanged |

## 5. Publish the tested flow

Publish only after all four tests have produced their expected results and any prompt or flowchart corrections have been retested.

1. Open the tested flow and confirm that the flowchart and **Activity** results are the ones you intend to release.
2. Optionally choose **Export** first to keep a reference copy of the flow definition. AWS documents that an exported flow cannot be re-imported in the console.
3. Choose **Publish**.
4. Optionally enter a release note, for example `Phase 1 manual triage with editable approval`, then choose **Confirm**.
5. Confirm that the version indicator shows the published version as live.

Publishing replaces the live version and clears the draft and its version history. If the flow is already shared and the administrator requires publish approval, **Publish** submits a request instead; the previous published version remains live until approval.

Publishing does not share the flow. To let others run it, choose **Share**, select users or groups and a role, then choose **Done**. Each runner still needs access to the **Ticket API** connector and completes their own connector sign-in. Publish the flow before creating the Phase 2 routine.

## 6. Basic troubleshooting

### The flow cannot find `getTicket` or `updateTicket`

- Confirm that the **Ticket API** connector is installed, shared with the user, and includes all three actions.
- In Step 2, add **Ticket API** under **Step settings → Capabilities → Specific items**. Do not add a Space or web search to compensate for a missing connector.
- If a required capability is missing when another user opens the flow, have that user install it from the flow's **Capabilities** area.

### The run pauses at sign-in, or actions return HTTP 401

1. Complete the connector sign-in if the run asks for it, then check that the separate `updateTicket` approval still appears.
2. If sign-in has expired or was revoked, open the connector and choose **Re-Connect**, or **Sign in** if it has never been used.
3. If API calls still return 401, follow the token, audience, and client-secret checks in [01-connector.md](01-connector.md). Do not paste tokens or secrets into a ticket, prompt, or troubleshooting note.

### The update does not pause, or fields are not editable

- Stop testing writes and inspect the connector's **Action permissions**. `updateTicket` must be **Always ask** at connector-owner level.
- Check that no user-level **Always allow** setting or Smart Approvals path bypasses the pause.
- Re-open Step 3 and confirm that it is the connector's `updateTicket` action, with all five fields populated and a **Needs input** approval before execution.
- If the review is read-only, revise Step 3 in chat and retest. Do not approve a form that does not show the values that will be written.

### The agent step fails validation or invents unsupported details

- Confirm that the complete `flow-agent-step.md` content is in **Instructions**, including the evidence rules and built-in category guide.
- Confirm the six output validations, **Max retries = 2**, and **Continue if validations fail** off.
- Check that the complete Step 1 ticket reaches the agent and that no web, Space, or other knowledge source was added.
- Shorten an over-limit note or suggestion: `resolverNote` is limited to 2000 characters and `aiSuggestion` to 4000. Do not bypass validation to force a write.

### `updateTicket` returns 400

Check the approved form values against the API rules:

- `category` must be `technical`, `business`, `account`, `leave`, or `device`.
- `resolver` must be empty or a valid email address.
- `resolverNote` must be at most 2000 characters and `aiSuggestion` at most 4000 characters.
- Step 3 must send only `status`, `category`, `resolver`, `resolverNote`, and `aiSuggestion`; do not add arbitrary ticket fields to the form.

Correct the flow mapping or the edited value, then run a new test. A failed run starts from the beginning when rerun, so use a fresh baseline.

### The ticket changes after denial or a 404

Treat this as a failed safety test:

1. Stop running the flow and inspect **Activity** for an unexpected `updateTicket` call.
2. Remove any alternate write path and restore the 404 stop or denial branch described above.
3. Recheck `updateTicket` approval permissions before another run.
4. Compare a fresh `getTicket` result with the baseline to identify exactly what changed. Do not issue a speculative corrective write before understanding the cause.

### The Web_App does not show an approved update

- Confirm that you approved rather than denied and that the run's `updateTicket` action returned HTTP 200.
- Refresh the list and reopen the ticket; check whether a category, status, or text filter is hiding it.
- Verify that the Web_App and Quick connector target the same deployed Ticket API environment.
- Check **Gợi ý AI** specifically: a non-empty value appears as read-only text; an empty value appears as **Chưa có gợi ý**. The Web_App does not provide an editor for `aiSuggestion` or send it in its own PATCH requests.

### Publishing is unavailable or pending

- Confirm that you are an owner of the flow and that required dependencies are available and published.
- If an administrator requires publish approval for an already shared flow, wait for approval. The existing published version remains live while the request is pending.
- If the flow was published successfully but others cannot find it, use **Share**; publishing and sharing are separate operations.

## 7. Requirements coverage

| Requirement | Coverage in this runbook |
|---|---|
| 9.5 — pause at `updateTicket` with **Needs input**, editable approval or denial | Sections 3.5, 3.6, and 4: five editable fields, explicit approval, denial path, and no-write summary |
| 9.6 — denial leaves the ticket unchanged | Sections 3.5 and 4, Test 2: deny after editing, no `updateTicket` call, full baseline comparison |
| 9.7 — 404 reports not found and never calls `updateTicket` | Sections 3.3 and 4, Test 3: `TK-999999`, immediate stop, no agent/update/create |
| 9.8 — test cases for approve-with-edit, deny, and not-found | Section 4, Tests 1–3; Test 4 additionally covers category correction |

## Official references

Checked on 2026-12-16:

- AWS Quick, [Flows](https://docs.aws.amazon.com/quick/latest/userguide/working-with-flows.html) — creating a flow in chat and managing flows from **Customize → Flows**.
- AWS Quick, [Editing a flow](https://docs.aws.amazon.com/quick/latest/userguide/flows-editing.html) — **Edit**, **Step settings**, **Instructions**, **Capabilities**, **Validations**, **Max retries**, and **Continue if validations fail**.
- AWS Quick, [Running and monitoring a flow](https://docs.aws.amazon.com/quick/latest/userguide/flows-running-monitoring.html) — **Run**, **Start**, **Needs input**, Mission Control, **Activity**, action inputs/outputs, and run-as-user access.
- AWS Quick, [Publishing a flow](https://docs.aws.amazon.com/quick/latest/userguide/flows-publishing.html) — draft versus published versions, **Publish**, **Confirm**, export caveat, and publish approval.
- AWS Quick, [Sharing a flow](https://docs.aws.amazon.com/quick/latest/userguide/flows-sharing.html) — sharing separately from publishing, per-user connector access, and user sign-ins.
- AWS Quick, [Connectors and tool permissions](https://docs.aws.amazon.com/quick/latest/userguide/connector-tool-permissions.html) — **Always ask** and action-level permissions.
- AWS Quick, [Managing Smart approvals](https://docs.aws.amazon.com/quick/latest/userguide/managing-smart-approvals.html) — why an enforced human approval must not be left to Smart Approvals.