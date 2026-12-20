# Phase 2: scheduled Ticket Triage routine

This runbook turns the published **Ticket Triage** flow (the Triage_Flow) into the daily Triage_Routine. It applies `quick/prompts/flow-batch-mode.md`, tests and republishes the flow, and configures a schedule that proposes triage for at most 10 open tickets while keeping every `updateTicket` write behind human approval.

> **Execution status:** this is a procedure, not a record of a live run. The batch-mode update, flow publication, routine creation, and Mission Control test must be performed in the demo Quick account at checkpoint 16. No live Quick test result is claimed here. Console behavior and terminology below were checked against the official AWS documentation listed at the end on 2026-12-16.

## Outcome and safety boundary

The finished routine has these properties:

- It runs the **published** Triage_Flow, not a draft or a second flow.
- It runs daily at a chosen local time in the routine owner's time zone.
- A blank `ticketId` selects batch mode; `reviewerEmail` is the routine owner's email address.
- Batch mode calls `listTickets` once with `status=open` and `limit=10`, then processes the returned tickets serially with loop concurrency 1.
- Each ticket gets its own editable **Needs input** approval request. An approval applies only to that ticket and that one `updateTicket` call.
- Nothing is written before explicit approval. Denying, stopping, or not answering leaves the affected ticket unchanged.
- The owner's Ticket API connector sign-in authorizes routine reads and writes. It is not shared with other users.

Use only demo or seed tickets. The Ticket API is in **ap-southeast-1**; if the Quick account is elsewhere, ticket data is processed outside that Region. See [the connector runbook's data-region warning](01-connector.md#6-data-region-warning).

## 1. Prerequisites

Before changing the flow:

1. Complete [01-connector.md](01-connector.md):
   - **Ticket API** is created and shared as needed.
   - `listTickets` and `getTicket` work through **Test action APIs**.
   - The routine owner has signed in to the connector.
   - Connector-owner action permissions set `updateTicket` to **Always ask**. This is the guardrail that prevents Smart Approvals from auto-approving the write.
2. Complete the Phase 1 flow in `02-flow-manual.md`. The flow name is **Ticket Triage**, its proposal step is **Propose category and resolution**, and its only write action is `updateTicket`.
3. Sign in to Quick as the intended routine owner. This person must be available to re-authenticate the connector and answer approval requests.
4. Have representative open seed tickets available:
   - At least 3 open tickets for the approve-two test.
   - At least 11 open tickets to prove that an eleventh ticket is not listed. If fewer are available, record the actual number and mark the ten-ticket boundary as not exercised rather than claiming it passed.
5. Open the batch prompt at [`quick/prompts/flow-batch-mode.md`](../prompts/flow-batch-mode.md). It is the source of truth for mode selection, the exact list query, serial processing, error handling, and per-ticket approval.

## 2. Apply batch mode, test the flow, and republish

### 2.1 Apply the batch prompt to the existing flow

1. Open **Ticket Triage** in the Quick flow editor.
2. Open the flow's chat/AI-assisted editing interface and submit the complete contents of `quick/prompts/flow-batch-mode.md` as the change request.
3. Confirm that Quick modifies the existing **Ticket Triage** flow. Do not accept a new flow, a second update path, a create/delete action, or a replacement connector.
4. Review the resulting structure against this contract:

   | Area | Required configuration |
   |---|---|
   | Inputs | Keep `ticketId` and `reviewerEmail`. Empty `ticketId` selects batch mode; non-empty selects single-ticket mode. `reviewerEmail` continues to populate `resolver`. |
   | Mode condition | Non-empty `ticketId`: do not call `listTickets`. Empty `ticketId`: do not run the original single-ticket `getTicket` step. |
   | Batch read | Exactly one `listTickets` call with `status=open` and `limit=10`. No other status and no larger limit. |
   | Empty result | Report `No open tickets to triage.` and finish without an update. |
   | Batch loop | Iterate in returned order with **loop concurrency 1**. Finish the current proposal, decision, and any approved update before the next iteration. |
   | Per-ticket proposal | Reuse **Propose category and resolution**, its validations, **Max retries: 2**, and Ticket_Connector-only capabilities. Use only facts from the current ticket. |
   | Per-ticket write | Populate the current ticket's own editable `updateTicket` form: proposed `status` and `category`, `resolver = reviewerEmail`, Vietnamese `resolverNote`, and `aiSuggestion`. |
   | Approval | Pause with **Needs input** immediately before every `updateTicket`. Require explicit approval; never carry one ticket's approval to another. |
   | Denial | Do not call `updateTicket`; report `Triage denied; ticket unchanged.` and continue to the next returned ticket. |
   | Errors | Stop on list, proposal/validation, missing-ID, or approved-update failure. Report the current ticket when available; never invent data or blindly retry a write. |
   | Completion | Summarize listed, approved/updated, denied/unchanged, and unprocessed counts without claiming unapproved tickets changed. |

5. In particular, verify that the batch prompt's manual test values are represented as:
   - `ticketId`: genuinely empty, not a made-up ID and not a literal `null` value.
   - `reviewerEmail`: the routine owner's real email address, not an address copied from ticket content.

### 2.2 Test both modes before publishing

Quick's **Run** action can run the draft, so use seed tickets and inspect the action inputs and run steps. These are required manual checks, not results already obtained:

| Test | Procedure | Expected result |
|---|---|---|
| Single-ticket regression | Run with a known open seed `ticketId` and the owner's `reviewerEmail`. | Uses `getTicket`, does not call `listTickets`, and produces one editable approval form for that ticket. Deny it if you do not intend to change this ticket. |
| Batch selection and cap | Run with `ticketId` empty and `reviewerEmail` set to the owner's email. | Calls `listTickets` exactly once with `status=open`, `limit=10`; no single-ticket `getTicket`; at most 10 returned tickets enter the loop. |
| Serial review | Observe the batch run through several iterations. | Only one ticket is being proposed/reviewed at a time. No next iteration starts until the current decision and any approved update finish. |
| Deny path | Deny at least one proposal. | No `updateTicket` for that ticket; its snapshot remains unchanged; the next ticket is handled independently. |
| Approved path | Approve one known seed ticket, optionally editing its note. | Exactly one `updateTicket` for that ticket with the approved form values. |
| Error/empty behavior, where practical | Use a controlled empty-list case or inspect the generated no-ticket branch. | No open tickets produces the specified message and no update; a read failure does not enter the loop or invent a replacement list. |

Do not approve a ticket you do not intend to change. Before publishing, correct any deviation from `flow-batch-mode.md` and retest the affected path.

### 2.3 Publish the tested version

1. Choose **Publish** for **Ticket Triage** after both modes pass.
2. Confirm that the published version contains batch mode and the approval pauses.
3. Create the routine only from this published flow. The official flow documentation requires publication before a routine can run and states that a routine uses the newly published version on its next run.
4. If you change the flow later, test and publish again; do not assume a draft change is what the existing routine runs.

## 3. Create the Triage_Routine

The current Routines documentation notes that routines now have their own **Routines** page. The flow's **Routines** tab remains the flow-specific place to create a routine for this published flow; use **Routines** afterward for management and run control.

### 3.1 Set the owner's schedule time zone

While signed in as the routine owner:

1. Open the account menu at the bottom left, then **Settings → Appearance and language**.
2. Set **Timezone** to the owner's actual time zone. AWS documents this setting as the time zone used for schedules, timestamps, and calendar availability.
3. If the routine form offers a separate time-zone selector, choose that same owner time zone explicitly. Otherwise, the Settings value is the value to verify before saving. AWS documents that a schedule created from chat uses the Settings time zone unless another zone is named.
4. After saving, verify the displayed next-run time. Re-check the schedule after any later time-zone change; do not assume a UTC wall-clock time is the owner's local time.

### 3.2 Configure the daily routine from the published flow

Open the published **Ticket Triage** flow, choose its **Routines** tab, and start routine creation. Use these values:

| Setting | Value |
|---|---|
| Routine name | **Ticket Triage - Daily Open Tickets** (or the team's agreed Triage_Routine name) |
| What runs | Published **Ticket Triage** flow |
| Trigger | **Schedule**, repeating **Daily** |
| Time | The agreed daily time, for example `08:00`, in the owner's verified time zone |
| Result destination | **Feed** unless the team has deliberately configured another supported destination |
| **Manual input** | **Off** |
| Inputs/instructions | The instruction text below, with the real owner email substituted |
| **Uses** | Only the capabilities needed by this flow, with the action permissions in section 3.3 |

With **Manual input** off, use the routine's instruction field to describe the inputs. Adapt only the email and schedule, not the safety rules:

```text
Run the published Ticket Triage flow in batch mode.

Leave ticketId empty. Do not invent, look up, or substitute a ticket ID.
Set reviewerEmail to owner@example.com, which is the routine owner's email address.

Use listTickets exactly once with status=open and limit=10. Process at most the
returned tickets serially with loop concurrency 1. For each ticket, use the
existing proposal step and editable updateTicket approval form. Keep resolver
as reviewerEmail. Require a separate explicit approval immediately before
every updateTicket call; never auto-approve and never reuse another ticket's
approval.
```

Replace `owner@example.com` with the routine owner's actual address before saving. Then verify the saved Inputs summary: `ticketId` must be empty and `reviewerEmail` must be that address. Do not leave `owner@example.com` in a real routine.

Turning **Manual input** off lets the scheduled run obtain its inputs from the instructions instead of waiting for a person to fill in a run form. It does **not** remove the approval pauses.

### 3.3 Require approval under Uses for every `updateTicket`

Under the routine's **Uses** settings, grant only the Ticket API capabilities the flow needs. Set action/tool permissions as follows:

| Capability/action | Routine permission |
|---|---|
| `listTickets` | Allow the read; no write approval can substitute for the update approval |
| `getTicket` | Allow only if retained for single-ticket mode; batch mode must use the list result rather than calling it per ticket |
| `updateTicket` | **Require approval** (or **Ask each time** where that is the displayed label) for **every invocation** |
| Any unrelated capability | Do not add it to this routine |

Do not select **Always allow** or an equivalent automatic-write setting for `updateTicket`.

Enforce the same boundary at connector level:

1. Open **Ticket API → Manage permissions/Action permissions** as described in [01-connector.md, section 3](01-connector.md#3-make-updateticket-always-require-approval).
2. Keep connector-owner permission for `updateTicket` at **Always ask**.
3. Do not replace it with **Let users choose** merely to make a user-level **Ask each time** setting available.

This is what prevents a Smart Approvals bypass. AWS evaluates existing permissions first: an action that policy requires a person to approve always goes to the user. Smart Approvals considers an action only when the connector author selected **Let users choose** **and** the user selected **Ask each time**. With **Always ask**, the action goes straight to the user and is not reviewed by Smart Approvals first. Leaving Smart Approvals enabled elsewhere therefore does not authorize this write.

Finally, save the routine and confirm it is enabled. The routine's **Uses** list is an allow-list; administrator, connector-owner, and user controls still apply, and the run waits whenever an action requires approval.

## 4. Trigger once and verify in Mission Control

> **Manual checkpoint 16 — not yet run.** Execute this section once in the demo Quick account and record the actual results. A test is a full routine run, not a dry run. Use seed tickets because the two approvals perform real updates.

### 4.1 Capture the baseline

1. Identify the open tickets that the batch can return, newest first. Record at least the first 11 IDs if available, and note which tickets are beyond the list cap.
2. For every ticket in the expected batch, record `ticketId`, `status`, `category`, `resolver`, `resolverNote`, `aiSuggestion`, and `updatedAt`. Use the Web_App or `getTicket`; do not rely only on a filtered `status=open` list after the run.
3. Label two tickets you will approve and ensure they are disposable seed tickets. All others in the batch are expected to finish unchanged and still `open`.

### 4.2 Trigger the routine

1. From the routine's **Routines** page/row (or the flow's **Routines** tab), use **Run**/**Run now** for the Triage_Routine. If your console exposes routine testing through chat instead, ask Quick to run a test of this specific routine and confirm it is a full run.
2. Open **Mission Control** and locate the new Ticket Triage run. The navigation popover provides pending inputs; **View all** opens the full Mission Control page.
3. Open the run details. Confirm that the run uses the newly published flow and is the only test run you need to evaluate.

### 4.3 Verify list behavior and the approval barrier

Before approving anything, check:

- The `listTickets` action appears once with inputs `status=open` and `limit=10`.
- The list contains at most 10 tickets, in returned order. If 11 or more were open, the eleventh ticket is not in the batch.
- No `updateTicket` has run and no ticket has changed while the first request waits.
- The run status is **Needs input** and its approval card shows the current ticket's editable form. The resolver is the owner email from `reviewerEmail`.

Because the batch loop has concurrency 1, this is **one run with sequential approval requests**, not up to 10 simultaneous flow runs. You should see at most one pending write at a time; over the whole run, Mission Control can present up to 10 **Needs input** requests.

If any write occurs before approval, stop the test and fix the **Uses** and connector **Always ask** permissions before continuing.

### 4.4 Approve exactly two and deny the rest

1. On the first request, review all fields. You may make a small edit to the Vietnamese resolution note to confirm that the routine form is editable. Choose **Approve**.
2. Verify that exactly one `updateTicket` call follows for that ticket. The next ticket then becomes the current **Needs input** request.
3. On the second request, choose **Approve**, with or without an edit. Again verify exactly one update for that ticket.
4. For every later request in this run, choose **Deny**. This exercises all remaining iterations, up to 10 total, without approving more writes. Do not approve a third ticket and do not let a previous approval carry forward.
5. Let the run finish after the final denial. Its summary should report the number listed, 2 approved/updated, and the remainder denied and unchanged.

If you intentionally want to test the unprocessed path instead of denying every remaining item, stop the run when the third request appears. The third and all later tickets must remain unchanged; record that they were unprocessed rather than denied. Do not describe a stopped run as completed.

### 4.5 Verify ticket outcomes

Compare post-run snapshots with the baseline:

| Ticket group | Required outcome |
|---|---|
| The two approved tickets | Exactly one update each; values match the respective approved forms. Their status may be `in-progress` or `done`, so do not require them to remain `open`. |
| Every denied ticket | No `updateTicket`; `status` remains `open`; `category`, `resolver`, `resolverNote`, `aiSuggestion`, and `updatedAt` remain unchanged. |
| Every ticket left unprocessed by a stopped run | No `updateTicket`; all recorded fields remain unchanged and `status` remains `open`. |
| Tickets beyond the first 10 | Not listed or processed by this run; unchanged. |
| Any other ticket | Unchanged. There must be no extra write from Smart Approvals or a parallel loop iteration. |

Also confirm that Mission Control shows the expected sequence of **Needs input** requests and no more than 10 for the run. Open the final run details to check action inputs/outputs and the summary.

Record the following as checkpoint evidence after the actual run:

- Date, Quick Region, routine name, and published flow version identifier if shown.
- Number of open tickets available, number returned by `listTickets`, and number of **Needs input** requests observed.
- The two approved ticket IDs and confirmation of their approved values in the Web_App/API.
- The denied or unprocessed IDs and confirmation that they stayed `open` and unchanged.
- Confirmation that no eleventh ticket was processed when at least 11 were open.
- Any console label difference and the documentation used to resolve it.

## 5. Owner connector sign-in, expiry, and Re-Connect

A routine runs the published flow with the routine owner's connector sign-ins. This is different from an on-demand flow run, which uses the access of the person who starts it.

| Stage | What the owner must know |
|---|---|
| Initial sign-in | The owner completes the Ticket API Cognito pop-up. Quick stores OAuth tokens in its token vault; it does not receive the Cognito password. Sharing the connector does not share the owner's session. |
| Access-token renewal | Quick uses the refresh token to renew the 60-minute access token automatically. |
| Refresh-token expiry | This stack configures a 30-day refresh-token lifetime. Refreshing does not create a new fixed 30-day window. Expiry or revocation requires interactive sign-in again. |
| Missing/expired sign-in during a run | Quick asks for sign-in with **Needs input**. If the owner does not sign in, the routine run fails. Approval is not a substitute for authentication. |
| **Re-Connect** | Open the **Ticket API** connector details as the owner (**Integrations**, or **Customize → Connectors** where that is the console path). Choose **Re-Connect**, or **Sign in** if the connector was never connected, and complete the Cognito pop-up. |
| Verify and resume operations | Use **Test action APIs** for `listTickets` and `getTicket`, then wait for the next schedule or deliberately trigger a new run. A failed/canceled run does not resume where it stopped. |

The owner's email in `reviewerEmail` is only the value proposed for the ticket's `resolver` field; it does not replace connector authentication. Likewise, another reviewer's sign-in does not repair the routine owner's expired connector session.

For secret/client-configuration errors and token troubleshooting, follow [01-connector.md, section 8](01-connector.md#8-troubleshooting). Do not log tokens or paste them into a third-party debugger.

## 6. Failure handling

| Situation | Expected behavior and recovery |
|---|---|
| Owner has not signed in, or sign-in expired | The run requests sign-in under **Needs input** and fails if the owner does not respond. The owner must **Re-Connect**, verify read actions, and start a new run or wait for the next schedule. Do not disable approval to work around this. |
| `listTickets` fails | Batch mode stops before the loop. No proposal or `updateTicket` occurs. Inspect the failed step in Mission Control, fix connector/API access, and rerun. |
| No open tickets | The flow reports `No open tickets to triage.` and finishes without a write. This is a successful empty batch, not a reason to invent IDs. |
| Proposal or validation fails | The batch stops at the current ticket. Earlier approved writes remain; later tickets are unprocessed and unchanged. Fix the cause before deciding whether a new full run is safe. |
| Reviewer denies a write | That ticket remains unchanged, and the serial loop proceeds to the next returned ticket. Denial is independent of every other ticket. |
| Approval request receives no response | The run waits in **Needs input**; the request can expire. No approval means no write. Review promptly and do not treat an expired request as approval. |
| Approved `updateTicket` fails | The flow stops rather than silently skipping or blindly retrying. Inspect the API error and the current ticket; earlier writes are not rolled back, and later tickets remain unchanged. |
| Owner reaches an agent-hour limit | Quick blocks new agent invocations when the effective agent-hour limit reaches 100%, until the next billing cycle. Review the limit profile with the administrator; pending approvals are not a reason to bypass controls. |
| A rerun seems necessary | Running again starts from the first step; it is not a continuation, and earlier actions are not undone. Inspect prior writes before rerunning so you do not repeat work. |

## 7. Agent-hour and run usage

- A manually triggered routine test is a full run and consumes usage while its steps actively execute. A scheduled run does the same.
- AWS states that flow runs count toward agent hours while steps run. The agent-hour meter measures active Quick Flow runtime and **excludes idle and waiting time**; time paused at **Needs input** is not active flow execution.
- One run can contain up to 10 AI proposal steps, so repeated full tests consume more usage than a one-ticket Phase 1 test. No fixed per-run agent-hour estimate is asserted here because the documented measure is active runtime.
- In **Mission Control**, use the **Runs** view to filter flow activity by time range and inspect run status. Its summary cards include flow/run counts and **Agent hours** with the reset period.
- Administrators can use **Limit profiles** and per-user usage to inspect agent-hour consumption for the current billing cycle and assign caps. These are usage controls, not a fixed price estimate; consult the official Quick pricing page for commercial plan details.
- Pending work does not justify turning off approval. If usage must be reduced, run the test with fewer open seed tickets or disable the schedule after testing; do not weaken `updateTicket` permissions.

## 8. Requirements coverage

| Requirement | Coverage in this runbook |
|---|---|
| **10.2** — create a routine on the published flow with a daily schedule in the owner's time zone | Sections 2.3 and 3: publish the tested batch flow; verify the owner's **Settings → Appearance and language → Timezone**; create a daily routine from the flow's **Routines** tab; verify the saved next-run time. |
| **10.3** — `updateTicket` needs approval under the routine's **Uses** settings | Section 3.3: under **Uses**, set every `updateTicket` invocation to **Require approval/Ask each time**, never automatic. Section 4.3 verifies that no write occurs before approval. Connector-owner **Always ask** ensures Smart Approvals cannot bypass the requirement. |
| **10.4** — pending writes appear in Mission Control as **Needs input**; tickets not approved stay unchanged | Sections 4.2–4.5: trigger once, locate the run in Mission Control, verify up to 10 sequential **Needs input** requests, approve exactly 2, deny or stop before the rest, and compare snapshots to prove every unapproved ticket remains `open` and unchanged. |
| **10.5** — the routine uses the owner's connector sign-in and fails when it has expired | Sections 3.1–3.2 and 5: configure the routine as its owner; explain token refresh, the fixed 30-day refresh window, the sign-in request and failure, and owner **Re-Connect**. Section 6 covers related failures and safe rerun behavior. |

## Official references

Checked on 2026-12-16:

- AWS Quick, [Running and monitoring a flow](https://docs.aws.amazon.com/quick/latest/userguide/flows-running-monitoring.html) — published-flow routines, **Manual input** and **Uses**, routine connector sign-ins, **Needs input**, Mission Control, active-step agent hours, run statuses, expiry, and rerun behavior. The routine-specific statements are in [Running a flow on a routine](https://docs.aws.amazon.com/quick/latest/userguide/flows-running-monitoring.html#flows-run-on-routine).
- AWS Quick, [Routines](https://docs.aws.amazon.com/quick/latest/userguide/working-with-routines.html) — schedule creation, Settings time zone unless another is named, published versions, cloud runs, **Uses** access controls, approval waits, and full-run schedule tests.
- AWS Quick, [Settings](https://docs.aws.amazon.com/quick/latest/userguide/settings.html#settings-appearance) — **Appearance and language → Timezone** controls schedules, timestamps, and calendar availability.
- AWS Quick, [Monitor and manage agents and flows with Mission Control](https://docs.aws.amazon.com/quick/latest/userguide/mission-control.html) — pending inputs, run inspection, flow filters, run-count and agent-hour summaries, and the move of routine management to the **Routines** page.
- AWS Quick, [Connectors and tool permissions](https://docs.aws.amazon.com/quick/latest/userguide/connector-tool-permissions.html) — owner/user permission levels, **Always ask**, **Let users choose**, **Ask each time**, and write-task defaults.
- AWS Quick, [Managing Smart approvals](https://docs.aws.amazon.com/quick/latest/userguide/managing-smart-approvals.html) — existing policy is evaluated first, required human approvals always go to the user, and Smart Approvals eligibility requires **Let users choose** plus **Ask each time**.
- AWS Quick, [Authentication methods](https://docs.aws.amazon.com/quick/latest/userguide/quick-action-auth.html) — Custom OAuth app fields, token vault, and refresh-token-based access-token renewal.
- AWS Quick, [Integration workflows](https://docs.aws.amazon.com/quick/latest/userguide/integration-workflows.html#managing-action-connectors) — **Sign in**, **Re-Connect**, and **Test action APIs** on connector details.
- AWS Quick, [Managing limit profiles](https://docs.aws.amazon.com/quick/latest/userguide/managing-limit-profiles.html#agent-hours-metering) — active flow runtime is metered, idle/waiting time is excluded, usage views, billing-cycle limits, and enforcement at 100%.
- Amazon Cognito, [Refresh tokens](https://docs.aws.amazon.com/cognito/latest/developerguide/amazon-cognito-user-pools-using-the-refresh-token.html) — configurable validity, 30-day default, and the fixed validity window when refresh-token rotation is used.