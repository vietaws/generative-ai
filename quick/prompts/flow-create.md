Create an AWS Quick Flow named **Ticket Triage** for manually triaging one support ticket with human approval before any write.

## Flow inputs

Configure these inputs:

- `ticketId` — the ticket to read. This input is required for Phase 1.
- `reviewerEmail` — the reviewer's email address. Use it as the proposed ticket resolver.

## Step 1 — Read the ticket

Add the **Ticket_Connector** action `getTicket` and pass the `ticketId` input as the ticket ID.

- If `getTicket` returns HTTP 404, report `Ticket <ticketId> was not found.` and end the flow immediately.
- After a 404, never call `updateTicket`. Do not retry the write, create a substitute ticket, or continue to the agent or update steps.
- If the read fails for any other reason, stop without writing and report the read failure.
- Pass the complete returned ticket, including its current `category`, to Step 2.

## Step 2 — Propose the triage result

Add one agent step named **Propose category and resolution**.

Use the complete instructions in `quick/prompts/flow-agent-step.md` for this step. Those instructions contain the category guide inline, so this flow works without a Quick Space.

The agent step must produce exactly these values for Step 3:

- `category`: one of `technical`, `business`, `account`, `leave`, or `device`.
- `status`: the recommended status, either `done` or `in-progress`.
- `resolver`: the `reviewerEmail` input, unchanged.
- `resolverNote`: an actionable Vietnamese resolution note of at most 2000 characters.
- `aiSuggestion`: an English suggestion of at most 4000 characters in the required three-line format.

Configure the agent step with these validation rules:

1. `category` is one of `technical`, `business`, `account`, `leave`, or `device`.
2. `resolverNote` is Vietnamese and contains at most 2000 characters.
3. `aiSuggestion` follows the required format and contains at most 4000 characters.
4. `status` is `done` only for a known standard fix; otherwise it is `in-progress`.
5. `resolver` exactly matches `reviewerEmail`.

Set **Max retries** to **2**. If validation still fails after those retries, fail the agent step and do not call `updateTicket`.

For this agent step, configure **Ticket_Connector** as the only capability. Disable web search. Do not add a Space, another connector, or any other knowledge source. The agent step must not call `updateTicket` itself.

## Step 3 — Review and update the ticket

Add the **Ticket_Connector** action `updateTicket` for the same `ticketId`. Populate its editable form from the Step 2 proposal:

| `updateTicket` field | Value |
|---|---|
| `status` | Step 2 recommended `status` |
| `category` | Step 2 proposed `category` |
| `resolver` | `reviewerEmail` |
| `resolverNote` | Step 2 Vietnamese `resolverNote` |
| `aiSuggestion` | Step 2 `aiSuggestion` |

Before the action runs, pause with **Needs input** and show the reviewer the complete `updateTicket` form. The reviewer must be able to edit every field before approving. Require explicit approval for this action; do not auto-approve it or allow Smart Approvals to bypass the pause.

- When the reviewer approves, call `updateTicket` once with the approved, possibly edited values.
- When the reviewer denies, do not call `updateTicket`, do not retry or perform an alternative write, and report `Triage denied; ticket unchanged.`
- Never call `updateTicket` without this approval.

Do not add any other ticket actions. In particular, do not list, create, or delete tickets in this Phase 1 flow.