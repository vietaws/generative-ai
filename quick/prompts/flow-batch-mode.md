Modify the existing AWS Quick Flow **Ticket Triage** to support both single-ticket and batch modes. Keep its name, Ticket_Connector connection, **Propose category and resolution** agent step, and editable `updateTicket` approval action. Apply this change to the existing flow; do not create a second flow.

## Inputs and mode selection

Keep the existing flow inputs and configure them as follows:

- `ticketId` — allow this input to be empty. A non-empty value selects single-ticket mode; an empty value selects batch mode. Do not substitute a placeholder or invent an ID.
- `reviewerEmail` — the reviewer's email address. Keep using it as the proposed `resolver` in both modes.

Add a mode condition before the existing Step 1:

- When `ticketId` is non-empty, run **Single-ticket mode** below and do not call `listTickets`.
- When `ticketId` is empty, run **Batch mode** below and do not run the original single-ticket `getTicket` step.

## Single-ticket mode — preserve Phase 1

Keep the existing Phase 1 behavior unchanged:

1. Call `getTicket` with the supplied `ticketId`. On HTTP 404, report `Ticket <ticketId> was not found.` and end without calling `updateTicket`. On any other read failure, report the failure and stop without writing.
2. Pass the complete ticket to the existing **Propose category and resolution** agent step. Keep its current instructions, category guide, output fields, validations, **Max retries: 2**, and Ticket_Connector-only capabilities.
3. Populate the existing editable `updateTicket` form with the proposal: `status`, `category`, `resolver = reviewerEmail`, Vietnamese `resolverNote`, and `aiSuggestion`.
4. Before every `updateTicket`, pause with **Needs input**. Require explicit approval; never auto-approve or bypass the pause with Smart Approvals. On approval, call `updateTicket` once with the approved, possibly edited values. On denial, do not call `updateTicket` and report `Triage denied; ticket unchanged.`

## Batch mode — empty `ticketId`

### B1. List open tickets

Call `listTickets` exactly once with:

- `status` = `open`
- `limit` = `10`

Do not list another status or increase the limit. Use only the returned ticket list. If the call fails, report the error and stop the flow immediately: do not enter the loop, call `updateTicket`, or invent a replacement list.

If the call succeeds but returns no tickets, report `No open tickets to triage.` and end the flow. Do not call `updateTicket` and do not fabricate a ticket.

### B2. Process tickets serially

Create a loop over the tickets returned by B1, in their returned order, with **loop concurrency 1**. Process one ticket at a time. Wait until the current ticket's proposal, approval decision, and any approved update have finished before starting the next iteration. Never process tickets in parallel.

For each loop item, apply the existing Phase 1 proposal and update steps to that returned ticket:

1. Use the current loop ticket as the complete input to the existing **Propose category and resolution** agent step, with the same `reviewerEmail`. Do not alter the agent instructions, output fields, category guide, validations, retries, or capabilities. Do not replace missing ticket facts with guesses.
2. Populate an editable `updateTicket` form for the current loop ticket's own `ticketId`, using that iteration's proposal:
   - `status` = proposed `status`
   - `category` = proposed `category`
   - `resolver` = `reviewerEmail`
   - `resolverNote` = proposed Vietnamese note
   - `aiSuggestion` = proposed AI suggestion
3. Before this ticket's update, pause with **Needs input** and show the complete editable form. The reviewer must be able to edit every field and explicitly approve or deny it. Never auto-approve, never use Smart Approvals to bypass the pause, and never carry an approval over from another ticket.
4. If approved, call `updateTicket` once for the current loop ticket with that ticket's approved values. If denied, do not call `updateTicket` for that ticket, report `Triage denied; ticket unchanged.`, and leave it unchanged. A denial does not approve or reject any other ticket.
5. After a successful approved update or a denial, move to the next returned ticket only after the current iteration has finished.

### B3. Errors and completion

Stop on any error rather than silently skipping it. This includes a list failure, a missing or unusable ticket ID, an agent proposal or validation failure, and an approved `updateTicket` failure. Report which current ticket failed when available, end the batch without processing any later tickets, and never retry an update blindly or invent data to continue. A ticket that was not approved must remain unchanged.

When the batch ends, report a short summary: how many tickets were listed, approved and updated, denied and left unchanged, and not processed because an error stopped the run. Do not claim that a denied or unprocessed ticket was updated.

## Manual batch input and publishing

For a manual batch run, leave **`ticketId` empty** and set **`reviewerEmail` to the routine owner's email address**. Use that same owner email as the resolver in every per-ticket review form; do not use an address found in ticket content.

Do not add a create or delete operation, a second update path, or any automatic approval in either mode. Keep `updateTicket` as the only write operation and keep an editable **Needs input** approval immediately before every call.

After testing both modes, instruct the flow author to **republish the Ticket Triage flow** so the Phase 2 routine uses the updated version.
