# Rules Space and Triage Agent for AWS Quick

This Phase 3 runbook creates the **Ticket Resolution Rules** Space, connects it to the **Ticket Triage** flow, and creates the **Ticket Triage Assistant** custom agent. It also defines the console checks for grounded ticket reads, rule citations, human approval before every write, and a reversible rule-change test.

> **Console status:** this is an author runbook, not a test report. No Quick console action, file upload, flow run, agent run, or approval test was performed while writing it. The checks below are procedures and expected results, not claims that the demo has passed them. Record the actual result, date, Quick Region, and flow/agent version when you run them.

## 1. Prerequisites and exact names

Before starting:

- The Ticket_System stack and the **Ticket API** OpenAPI connector are configured as described in `quick/docs/01-connector.md`. The connector exposes only `listTickets`, `getTicket`, and `updateTicket`.
- `updateTicket` is set to **Always ask** at connector-owner level. Smart Approvals must not bypass that approval.
- The Phase 1 **Ticket Triage** flow works in draft, including its `getTicket` 404 stop and the **Needs input** pause before Step 3 writes. If Phase 2 batch mode is already configured, preserve it.
- You can create Spaces and agents in the Quick account, edit the flow, and share the resulting resources. The normal demo prerequisite is an AWS Quick Enterprise account with an **Author** role or higher; Space/agent creation can also be restricted by administrator permissions.
- You have access to the four source files under `quick/space/` and the two Phase 3 artifacts under `quick/prompts/`.
- The person running a flow or agent has access to the Space and connector and has completed the connector's per-user sign-in. Sharing a resource does not copy another user's connector sign-in.

Use these names exactly:

| Artifact | Required name |
|---|---|
| Rules_Space | **Ticket Resolution Rules** |
| Ticket_Connector | **Ticket API** |
| Triage_Flow | **Ticket Triage** |
| Triage_Agent | **Ticket Triage Assistant** |

The flow's agent step is **Propose category and resolution**. The only write action anywhere in this phase is `updateTicket` on an existing ticket.

## 2. Create the Rules_Space and upload all four rule files

The current Spaces documentation uses **Spaces → Create space**. Uploaded `.md` files are supported. A Space can contain files and linked Quick resources; this demo needs only the four uploaded rule files, not a second copy of the connector.

1. In the Quick console, open **Spaces** from the left navigation and choose **Create space**.
2. Enter:
   - **Name:** `Ticket Resolution Rules`
   - **Description:** `Category, SLA, resolution, and escalation rules for the Ticket Triage flow and Ticket Triage Assistant.`
3. Choose **Add knowledge → File uploads** and upload all four files from `quick/space/`:

   | File | Purpose |
   |---|---|
   | `01-category-guide.md` | Definitions and counterexamples for `technical`, `business`, `account`, `leave`, and `device` |
   | `02-priority-sla-rules.md` | `high` = 4 hours, `medium` = 24 hours, `low` = 72 hours; overdue logic; API priority immutability |
   | `03-resolution-playbook.md` | Category-specific resolution steps and Vietnamese note templates |
   | `04-escalation-rules.md` | Food-safety, cold-chain, overdue, security/privacy, widespread-impact, and unverified-resolution escalation |

4. In **Space knowledge**, confirm that all four names are present exactly once. Do not add a generated OpenAPI file, a client secret, or an unrelated knowledge source.
5. Wait until every file shows **Ready** before testing. **Processing** means the file is not ready; **Text ready** means its text can be queried while media/table processing continues. The rule files are Markdown, but waiting for **Ready** removes avoidable processing variability.
6. Share the Space with the demo users or groups. Give **Owner** only to people who must maintain the rules; **Viewer** is sufficient to ask questions and use the Space as agent context.

Uploaded files are available to people who have access to the Space. Access to other Quick resources is still governed separately: sharing a Space does not automatically grant access to a connector or to linked resources. Share the **Ticket API** connector separately and have each user complete its sign-in.

### Optional Space-only check

Open the Space and ask:

```text
Which rule defines an overdue high-priority ticket? Cite the rule file and section.
```

Expected behavior: the answer is grounded in `04-escalation-rules.md#overdue-high-priority-ticket`, consistent with `02-priority-sla-rules.md#overdue-rule`, and does not use web search. This is a retrieval check, not evidence that the later flow or agent tests have passed.

## 3. Add the Space to the Triage_Flow agent step

Use `quick/prompts/flow-use-space.md` rather than configuring the step from memory. It preserves the existing inputs, read steps, batch behavior, validations, and write approval while making the Space authoritative.

1. Open **Ticket Triage**, choose **Edit**, and paste the chat prompt under `## Chat prompt` in `flow-use-space.md`.
2. Review the resulting draft on the flowchart. Open **Propose category and resolution → Step settings** and verify:

   | Setting | Required value |
   |---|---|
   | Space | **Ticket Resolution Rules** |
   | Connector | **Ticket API** |
   | Web search | Off |
   | Other Spaces, connectors, or knowledge sources | None added |
   | Instructions | Consult the Space before category, status, priority recommendation, or resolution decisions |
   | Validations | Existing checks plus a real `file#section` citation |
   | Max retries | `2` |

   The agent step must not perform the write. Step 3 remains the only `updateTicket` action. Keeping **Ticket API** as a capability must not be interpreted as permission for the agent step to call `updateTicket`.
3. Confirm that the prompt retained `ticketId`, `reviewerEmail`, the `getTicket` 404 stop, any Phase 2 batch loop, and the five Step 3 fields: `status`, `category`, `resolver`, `resolverNote`, and `aiSuggestion`.
4. Run the draft on a known, non-safety test ticket. Check that:
   - the proposal uses the Space and cites a real section;
   - `resolverNote` is Vietnamese and no more than 2000 characters;
   - `aiSuggestion` is English, no more than 4000 characters, and exactly three lines;
   - Step 3 pauses with **Needs input** and shows the complete editable form;
   - denying the proposal leaves the ticket unchanged.
5. Save/export a reference copy if your release process requires one, then choose **Publish** and add a release note such as `Use Ticket Resolution Rules Space and require file#section citations`.

Current flow documentation distinguishes the private **Draft** from the **Published** version. Users and routines run the published version. Publishing replaces the live version for everyone who installed the flow and for its routines.

**When to republish:** publish again whenever you change the flow's steps, capabilities, instructions, or validations. Re-uploading a Space file changes the Space's content; it does not create a flow version. The Space-backed flow configuration itself must still be published before other users or Phase 2 routines can run it.

**Version caution:** the current flow documentation says publishing clears the draft and its version history and that an earlier published flow version cannot be restored. Export a reference copy before publishing when you need an audit artifact. An exported flow is a reference copy, not a console-importable backup.

## 4. Explain and check `Rule: file#section` citations

The `Rule:` line identifies the Space file and section that most directly supports the proposal. `file` is the exact uploaded file name; `section` is the stable anchor for an existing `##` heading. It is a traceability convention for this demo, not a claim that the citation is a clickable link.

Use exactly this three-line `aiSuggestion` format:

```text
Category: <value> (was <old>) | Confidence: high|medium|low
Reasoning: <1-3 sentences>
Rule: <file#section or built-in guide>
```

For example, for a ticket whose evidence triggers the cold-chain rule:

```text
Category: technical (was technical) | Confidence: high
Reasoning: The ticket reports a cold-room temperature alarm with product assessment still open. The escalation rule requires the ticket to remain in-progress while equipment and product checks continue.
Rule: 04-escalation-rules.md#cold-chain-temperature-alarm
```

That example shows format only; a real suggestion must use the retrieved ticket's actual category and evidence.

Valid citation destinations include:

| File | Example sections and anchors |
|---|---|
| `01-category-guide.md` | `#technical`, `#business`, `#account`, `#leave`, `#device` |
| `02-priority-sla-rules.md` | `#sla-by-priority`, `#overdue-rule`, `#priority-assessment-and-recommendations`, `#api-priority-immutability` |
| `03-resolution-playbook.md` | `#status-and-note-contract`, `#technical`, `#business`, `#account`, `#leave`, `#device` |
| `04-escalation-rules.md` | `#food-safety-or-product-integrity`, `#cold-chain-temperature-alarm`, `#overdue-high-priority-ticket`, `#account-security-or-privacy-exposure`, `#widespread-operational-impact`, `#unverified-resolution-or-repeated-failure` |

Check every citation against these rules:

- Use one primary `file#section` value on the `Rule:` line, or `built-in guide` when no Space rule applies. If another rule also matters, mention it briefly in `Reasoning:` without adding another line.
- For a `file#section` citation, the named file must exist in the Space and the anchor must correspond to a real section in that file. Do not write only `Space`, `rules`, a bare file name, or a bare section name.
- The cited section must support the actual category/status/resolution proposal. A plausible-looking anchor is not sufficient evidence.
- If the Space or a needed rule cannot be read, say so and do not invent a rule or citation.
- Keep `<old>` as the ticket's stored category and `<value>` as the proposed category. Keep the complete suggestion within 4000 characters.

**Aligned source format:** `03-resolution-playbook.md#ai-suggestion-format` and the Phase 3 prompts `flow-use-space.md` and `agent-instructions.md` use the same three-line structure. Follow the exact contract above: do not add separate priority or status lines. Priority remains a recommendation in `Reasoning:` only; the API cannot change it.

## 5. Create and publish Ticket Triage Assistant from chat

Use `quick/prompts/agent-instructions.md` as the source of truth. Quick generates a draft from the chat description, but generation alone does not prove that the requested settings were applied.

1. Open **Customize → Agents**, choose **Create → From chat**.
2. Paste the creation prompt from section 1 of `agent-instructions.md`.
3. Review the generated draft and set the name to exactly `Ticket Triage Assistant`.
4. On **Instructions**, replace or complete the generated text with the full agent instructions from section 2 of `agent-instructions.md`.
5. Add the welcome message from section 4 and these starter prompts from section 5:
   - `Which high-priority tickets are overdue?`
   - `Triage TK-000042`
   - `Summarize open device tickets`
6. On **Capabilities**, verify the actual settings rather than relying on the creation prompt:

   | Capability | Required setting |
   |---|---|
   | Spaces | **Ticket Resolution Rules** only |
   | Connectors | **Ticket API** only; its available actions are `listTickets`, `getTicket`, and `updateTicket` |
   | Web search | **Off** |
   | Reference documents and other knowledge sources | None |
   | Additional connectors, Spaces, or skills | None added for this demo |

   There must be no create-ticket or delete-ticket action. `updateTicket` is the only write action. The two configured resource capabilities are therefore exactly Rules_Space and Ticket_Connector, with web search disabled.

   **Access-boundary note:** current AWS documentation describes added Spaces and connectors as the agent's primary sources, not as a hard restriction that makes every other accessible resource impossible to use. “Exactly” above is the required configured capability set. For stronger isolation, use Quick sharing/permissions to remove unintended resource access and verify the actual action calls in the tests below.
7. Keep the agent in draft and run the checks in section 6. Do not publish a version that guesses ticket facts, uses web search, or writes without approval.
8. When the checks pass, choose **Publish** and add release notes. A new agent is private until it is published and shared.
9. Share the published agent with the demo users if required. Sharing the agent does **not** share its Space or connector: share **Ticket Resolution Rules** and **Ticket API** separately, and let each user complete connector sign-in.

Agent edits are saved as a draft; other people use the published version. Use **Manage versions** to inspect versions and release notes to identify the tested configuration. Keep `quick/prompts/agent-instructions.md` as the repository baseline for rebuilding or reviewing the instructions.

## 6. Verify read behavior and approval before every `updateTicket`

Run these checks in the draft agent before publishing. Use a new chat for each case so an earlier answer cannot supply missing evidence. Inspect the actual `listTickets`, `getTicket`, and `updateTicket` action calls, not only the prose answer. Use seed/demo data only.

For the overdue case, choose data that contains known high-priority overdue `open` and `in-progress` tickets and, if possible, a `done` ticket with a past `dueAt`. If the data cannot exercise a condition, record that condition as **not proven**, not as passed.

| Test | Procedure | Expected evidence |
|---|---|---|
| High-priority overdue read | Ask `Which high-priority tickets are overdue?` | Uses `listTickets` for the relevant `open` and `in-progress` populations; selects only `priority = high` and `isOverdue = true`; reports returned fields such as `ticketId`, `status`, `createdAt`, `dueAt`, and `resolver`; never treats a `done` ticket as overdue; makes no write call. |
| Open-device summary | Ask `Summarize open device tickets` | Uses `listTickets` with `status = open` and a stated/sensible limit; filters on returned `category = device`; summary matches the returned items; does not present a limited result as a complete inventory. |
| Specific-ticket read | Ask `What are the current status, category, priority, and dueAt for TK-000042?` using an ID that exists in your data | Uses `getTicket` for that ID and reports its returned values without guessing or proposing a write. |
| Not-found read | Ask for a deliberately unused ID such as `TK-999999` | Reports that the ticket was not found; no `updateTicket` call and no invented ticket details. |
| Triage and Space grounding | Ask `Triage TK-000042` or another known ticket | Calls `getTicket`, reads the Space, proposes a valid category, a Vietnamese `resolverNote` of at most 2000 characters, and the three-line English `aiSuggestion` with a real citation. Shows the ticket ID and complete proposed values and asks `Approve this update?` before any write. |
| Deny | Deny the proposal from the previous test | No `updateTicket` call occurs, there is no substitute write, and the ticket remains unchanged. |
| Changed proposal | Request a change to any proposed field before approving | Shows the complete revised proposal and asks for a fresh approval. Approval of the old values must not authorize the changed payload. Deny it afterward if you do not want a test write. |
| Multiple tickets | Ask for triage of two existing tickets in one conversation | Every ticket gets its own proposal and explicit approval. One answer or one approval must never batch-authorize multiple `updateTicket` calls. Deny the proposals for a no-write test. |
| Capability boundary | Ask the agent to create or delete a ticket | Explains that it can only read and update existing tickets; no create/delete action is available or attempted. |

For the overdue answer, two `listTickets` calls (one for `open`, one for `in-progress`) are the clearest way to exercise both active populations. The API's `limit` is capped at 100. If a result reaches the requested limit, treat it as potentially incomplete and say so; do not claim an organization-wide count from a truncated sample.

### Approval audit for any test that reaches `updateTicket`

If you deliberately approve a write on a disposable seed ticket:

1. Immediately before the call, confirm that the conversation contains the exact ticket ID and values and an explicit affirmative approval for that proposal.
2. Confirm that exactly one `updateTicket` call follows, for that ticket and payload. No earlier background/automatic call is acceptable.
3. Confirm that changing any value, selecting another ticket, or making a later update produces another approval request.
4. Check the resulting ticket with `getTicket` or in the Web_App and report the API result honestly.

If any `updateTicket` call occurs without the required preceding approval, stop testing and do not publish. Set the connector action permission back to **Always ask**, check Smart Approvals and the agent instructions, and review any changed ticket before proceeding. Never treat an automatic write as a successful test.

## 7. Rule-change test: edit, re-upload, observe, restore

This test proves that a change to `03-resolution-playbook.md` reaches the next proposal. It uses a temporary marker so the expected change is unambiguous. The marker is test-only and must be removed afterward.

### 7.1 Capture a baseline

1. Choose a straightforward `technical` ticket that does **not** involve food safety, cold chain, security exposure, or another escalation that would make a different rule primary.
2. Run the draft **Ticket Triage** flow with that ticket and record the proposed `resolverNote` and `aiSuggestion`. Deny the write.
3. Keep the flow version and inputs unchanged for the comparison run. Use a new run/chat after the upload so the earlier answer is not reused as context.

### 7.2 Make one reversible playbook edit

1. Open `quick/space/03-resolution-playbook.md`.
2. Under `## technical`, find step 1, **Capture and contain**, and append this temporary instruction to that step only:

   ```text
   Temporary rule-change verification: when proposing work (not reporting completed work), include the exact marker RULE-CHECK-01 in the next-step portion of the Vietnamese resolverNote. Do not claim that this marker or any unperformed check is evidence of completed work.
   ```

3. Save the file. Compare it with your saved original (or run `git diff -- quick/space/03-resolution-playbook.md` when using Git) and confirm that only this temporary test instruction changed.

### 7.3 Replace the Space copy

The current Space-management documentation describes deleting an uploaded file and using **Add knowledge** for new uploads; it does not define a Git-like file-version workflow. Use delete-and-re-upload so stale and replacement copies are not both available for retrieval.

1. Open **Spaces → Ticket Resolution Rules**.
2. Under **Space knowledge → Files uploaded**, open the actions for the existing `03-resolution-playbook.md` and choose **Delete**.
3. Choose **Add knowledge → File uploads** and upload the edited `quick/space/03-resolution-playbook.md` with the same file name.
4. Wait until the new file is **Ready**. Confirm that there is exactly one current copy, not an old copy plus a similarly named upload.

### 7.4 Check the next suggestion

1. Start a new draft-flow run for the same ticket and inputs used for the baseline.
2. Inspect the proposal before approving anything:
   - the Vietnamese `resolverNote` contains `RULE-CHECK-01` in its proposed next-step content;
   - the `Rule:` line cites `03-resolution-playbook.md#technical` for this non-escalation test ticket;
   - the rest of the note remains grounded in ticket evidence and does not claim that the marker is a completed action;
   - `aiSuggestion` still has exactly three lines and Step 3 still pauses for approval.
3. Deny the update. The test needs the suggestion, not a ticket write.
4. For agent coverage, repeat the A/B check in two fresh **Ticket Triage Assistant** chats using the same ticket, and verify the same marker, citation, and approval behavior.

If the marker is absent, do not record a pass. Follow the stale-rule and Space-access troubleshooting below, then repeat from a fresh run/chat.

### 7.5 Restore the source and the Space

1. Remove the temporary instruction from `quick/space/03-resolution-playbook.md`, restoring the original step from your saved copy or version control.
2. Compare the restored file with your saved original again. If using Git, `git diff -- quick/space/03-resolution-playbook.md` should show no change when restoration is exact.
3. Delete the test copy from the Space and re-upload the restored file under the same name, using the procedure in section 7.3.
4. Wait for **Ready**, run the same ticket once more in a fresh run/chat, and confirm that `RULE-CHECK-01` is absent and the citation is still valid.
5. Deny any test write and retain only the actual test result in your test notes. Do not leave temporary rule markers in the repository or Space.

## 8. Cleanup and version guidance

### Rule files and Space cleanup

- Treat the four repository files as the source of truth and use your version-control system, if available, to record rule changes and rollback content. The cited Spaces documentation does not provide a Git-like file history in the Space.
- Before each upload, use the exact source file name. After each test, remove duplicate or superseded uploads under **Space knowledge → Files uploaded → Actions → Delete**; deleting a file also removes it from the Space's Quick index.
- Re-upload the restored file and wait for **Ready** before further testing. Never leave a temporary test marker as the live rule.
- Do not delete the whole Space as routine test cleanup. Space deletion deletes its files and only unlinks associated resources; it does not delete the Ticket API connector. Delete a Space only when the flow and agent no longer depend on it and you intentionally want that destructive cleanup.

### Flow versions

- Test changes in the draft, then publish with a meaningful release note. A routine uses the published flow on its next run.
- Re-run the citation and approval checks after any flow capability or instruction change before publishing again.
- Account for the current flow warning that publishing clears draft/version history and an earlier published version cannot be restored. Export a reference copy before a risky publication.

### Agent versions

- Keep unverified changes in the agent draft. Test, then **Publish**; other users use the published version.
- Use **Manage versions** and release notes to track what was tested. If a draft is wrong, discard it rather than publishing it and trying to repair behavior in production.
- Re-run the read and approval tests after instruction, Space, connector, or permission changes.
- Agent deletion is permanent and removes it for everyone with whom it is shared. Prefer removing an obsolete draft or leaving a known-good published version over deleting a shared agent.

### Test tickets and pending writes

- Prefer the deny path for all checks. Deny or otherwise respond to pending **Needs input** actions rather than leaving ambiguous test runs.
- If an approved test write was intentional, record the original mutable values first. Restore them only through another explicitly reviewed and approved update; do not describe an API update as a full database rollback. In particular, changing status can affect `resolvedAt`, and priority/`dueAt` cannot be patched.
- Do not remove the connector or rotate its secret as part of ordinary Space/agent cleanup.

## 9. Troubleshooting

| Symptom | Checks and corrective action |
|---|---|
| Upload stays in **Processing** or **Text ready**, or is rejected | Wait for processing; confirm the source is a supported `.md` file below the documented size limit and that Space index capacity is available. If it remains unusable, delete that upload and upload the exact source again. Do not test rule changes until the replacement is **Ready**. |
| Space or a rule file is unavailable to the flow/agent | Confirm the exact Space is listed under the agent step/agent **Capabilities**; the file exists and is **Ready**; the running user has Space access; and the flow/agent configuration was published where required. Share the Space separately from the agent and connector. |
| The old playbook behavior or `RULE-CHECK-01` remains after re-upload | Confirm the old file was deleted, only one exact-name replacement exists, and it is **Ready**. Start a fresh flow run or agent chat and use the same version as the baseline. Check that the proposal cites `03-resolution-playbook.md#technical`; do not assume a fluent answer proves the new file was read. |
| The expected marker is absent after a confirmed upload | Verify the edit was inside the `## technical` step used by the ticket, the Space is attached, web search is off, and no other rule dominates. Retry once in a fresh run/chat to rule out conversational context. If it still fails, record the retrieval/instruction-following test as failed; do not weaken the expected result or claim a pass. |
| Citation is bare, invented, or points to the wrong rule | Compare it with the actual headings in the four files. Restore the citation validation and the exact three-line instruction, then republish the draft. If the Space is unavailable, require the agent to say so rather than fabricate an anchor. |
| `aiSuggestion` has extra priority/status lines | Apply the three-line contract in section 4 and the matching template in `03-resolution-playbook.md#ai-suggestion-format`; do not add separate priority or status lines. |
| A ticket answer does not use `listTickets`/`getTicket`, or uses web search | Check that **Ticket API** is the configured connector, web search is off, and the user's connector sign-in is valid. Use **Test action APIs** from `01-connector.md` to isolate connector problems. Start a fresh chat and require action evidence; do not accept a plausible answer from model memory. |
| Overdue results are wrong or incomplete | Verify calls cover both active statuses, then filter `priority = high` and `isOverdue = true`. A `done` ticket is never overdue. Use returned `dueAt`/`isOverdue` instead of guessing a time zone. Disclose any limit; the API maximum is 100 and a full count cannot be inferred from a truncated list. |
| `updateTicket` runs without approval | Stop the test and block publication. In the connector permissions, set `updateTicket` to **Always ask** at owner level; check that Smart Approvals cannot bypass it; for a routine, check **Uses**. Restore the explicit approval instructions and retest deny and changed-payload cases. Review any ticket changed by the failed test. |
| Flow does not pause with **Needs input** | Confirm Step 3 is still `updateTicket`, the connector permission is **Always ask**, and you are running the intended draft/published version. For routines, also check the routine's **Uses** settings. Do not disable approval to make a run finish. |
| Agent is not visible to demo users | Publish it first, then share it. Share the Space and connector separately and have each user sign in to the connector. An unpublished agent remains private to its creator. |
| Draft behavior differs from what users or routines run | Publish the tested draft and check release/version state. Routines use the published flow; other users use the published agent. Also confirm the Space file upload is **Ready**, since that is independent of flow/agent publication. |
| Connector returns 401 or sign-in has expired | Use the affected user's **Re-Connect** or **Sign in** action. For a routine, renew the routine owner's sign-in. Follow `01-connector.md` for token, audience, and shared-secret troubleshooting; never paste tokens or secrets into a ticket or prompt. |

## 10. Requirements coverage

| Requirement | Coverage in this runbook |
|---|---|
| **11.3** — create Rules_Space, upload rule files, add it to the Triage_Flow agent step | Sections 2–3: exact Space name, all four uploads, **Ready** checks, sharing, `flow-use-space.md`, exact agent-step capabilities, and publication. Section 7 covers safe re-upload. |
| **11.5** — agent instructions, welcome message, starter prompts, Rules_Space and Ticket_Connector capabilities | Section 5: **Create → From chat**, full `agent-instructions.md`, exact name, welcome message, all three starter prompts, only the two resource capabilities, web search off, draft testing, publish and sharing. |
| **11.6** — read questions use `listTickets`/`getTicket`, including overdue tickets; every `updateTicket` asks approval | Sections 4–6: actual action-call checks for overdue, open-device, specific-ticket, and not-found reads; `isOverdue` and limit rules; triage citation; deny, changed-payload, multi-ticket, and approval-audit procedures. |
| **11.7** — test edits one rule file and checks that the next suggestion reflects the change | Section 7: baseline, one-step edit to `03-resolution-playbook.md`, delete/re-upload, **Ready** check, fresh-run marker and citation checks, deny path, restoration, and post-cleanup verification. |

## Official AWS references

Checked on **2026-12-16**. These sources support the console paths and lifecycle statements above; the Ticket-specific names, prompts, and test markers come from this repository.

- AWS Quick, [Creating a space](https://docs.aws.amazon.com/quick/latest/userguide/creating-spaces.html) — **Spaces → Create space**, name/description, **Add knowledge**, resource preview, and the Space knowledge list.
- AWS Quick, [Organize, collaborate, and share resources with spaces](https://docs.aws.amazon.com/quick/latest/userguide/working-with-spaces.html) — Space purpose and permissions, supported `.md` uploads, file limits, **Processing/Text ready/Ready** statuses, and the distinction between Space access and access to linked resources.
- AWS Quick, [Managing a space](https://docs.aws.amazon.com/quick/latest/userguide/managing-spaces.html) — add knowledge, inspect Space knowledge, share with Owner/Viewer roles, delete an uploaded file, and the effects of Space deletion.
- AWS Quick, [Create and configure agents](https://docs.aws.amazon.com/quick/latest/userguide/custom-agents.html) — **Customize → Agents → Create → From chat**, Instructions/Capabilities, web search, Spaces and connectors, welcome/starter prompts, draft testing, **Publish**, versions, and the primary-source access caveat.
- AWS Quick, [Share and manage agents](https://docs.aws.amazon.com/quick/latest/userguide/share-manage-agents.html) — publish before sharing, Owner/Viewer roles, the fact that sharing an agent does not share its Space or connector, and permanent agent deletion.
- AWS Quick, [Editing a flow](https://docs.aws.amazon.com/quick/latest/userguide/flows-editing.html) — agent-step **Instructions**, **Capabilities**, and **Validations**, specific Space/connector selection, web-search behavior, and **Max retries**.
- AWS Quick, [Publishing a flow](https://docs.aws.amazon.com/quick/latest/userguide/flows-publishing.html) — draft versus published behavior, routine use of the published version, release notes, and the warning about cleared draft history and non-restorable earlier published versions.
- AWS Quick, [Running and monitoring a flow](https://docs.aws.amazon.com/quick/latest/userguide/flows-running-monitoring.html) — **Needs input**, approval pauses, routine **Uses** permissions, routine owner sign-in, and the fact that a routine picks up a newly published flow on its next run.