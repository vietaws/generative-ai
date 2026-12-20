Use this chat prompt in AWS Quick to change the existing **Ticket Triage** flow for Phase 3. It adds the **Ticket Resolution Rules** Space to the flow's agent step. Run it after the Phase 1 flow works; if Phase 2 batch mode is already configured, keep it unchanged.

## Chat prompt

Update the existing AWS Quick Flow named **Ticket Triage** so that its triage suggestions follow the Rules_Space named **Ticket Resolution Rules**.

Make only the changes below. Keep the existing flow inputs (`ticketId` and `reviewerEmail`), the `getTicket` read step and its 404 stop behavior, the Step 3 `updateTicket` action, and any batch-mode behavior already configured. Do not remove the `Ticket_Connector` capability from any step.

### 1. Add the Rules_Space to the agent step

Open the agent step named **Propose category and resolution** and change its capabilities and knowledge sources:

- Add the **Rules_Space** (**Ticket Resolution Rules**) so the step can read `01-category-guide.md`, `02-priority-sla-rules.md`, `03-resolution-playbook.md`, and `04-escalation-rules.md`.
- Keep **Ticket_Connector** (**Ticket API**) as a capability.
- Use only these two capabilities. Disable web search. Do not add another Space, connector, or knowledge source.
- The agent step must still not call `updateTicket` or any other write action. Only Step 3 may write, and only after approval.

Add this instruction at the start of the agent step's task instructions:

> Consult the Rules_Space before proposing any category, status, priority recommendation, or resolution. Read the relevant rule files first and base the proposal on them. The Space rules are authoritative for this phase; the inlined category guide remains background only. Use the rule files for category definitions, SLA and overdue decisions, resolution playbooks, and escalation. Do not rely on memory of the rules when the Space is available.

If the Space or a needed rule file cannot be read, say so in the proposal and do not invent a rule or a citation.

### 2. Require a rule citation in `aiSuggestion`

Keep the existing three-line `aiSuggestion` format and its English language requirement, but replace the last line so it cites the Space file and section actually used:

```text
Category: <value> (was <old>) | Confidence: high|medium|low
Reasoning: <1-3 sentences>
Rule: <file#section>
```

For the `Rule:` line:

- Use the exact `file#section` form, for example `01-category-guide.md#technical`, `02-priority-sla-rules.md#overdue-rule`, `03-resolution-playbook.md#device`, or `04-escalation-rules.md#cold-chain-temperature-alarm`. Use only sections that exist in the named file.
- Cite the rule that most directly supports the category, status, and resolution. Name the rule file and its section; do not write only `Space`, `rules`, `built-in guide`, a bare file name, or a bare section name.
- Do not invent a section anchor. Choose an anchor that exists in the uploaded rule files, for example the category sections in `01-category-guide.md`, `#overdue-rule` in `02-priority-sla-rules.md`, the category playbooks in `03-resolution-playbook.md`, or the escalation sections in `04-escalation-rules.md`.
- When more than one rule applies, cite the primary rule in the `Rule:` line and mention the other rule briefly in `Reasoning:`. Keep the value to exactly three lines.
- Keep the complete `aiSuggestion` within 4000 characters and keep all facts grounded in the retrieved ticket.

Do not replace the three-line format with a longer template and do not add headings, bullets, code fences, or extra lines.

### 3. Preserve the output fields and validation

The agent step must still produce these five values for Step 3:

- `category`: one of `technical`, `business`, `account`, `leave`, or `device`.
- `status`: `done` or `in-progress` under the existing known-standard-fix rule; never `open` for this proposal.
- `resolver`: the `reviewerEmail` input exactly as supplied.
- `resolverNote`: actionable Vietnamese text of at most 2000 characters, written as a recommendation or a supported account of work, never as an invented completed fix.
- `aiSuggestion`: English, at most 4000 characters, exactly the three lines above, including the `Rule: file#section` citation.

Keep every existing validation rule and add the citation check. Before returning the five fields, validate all of the following:

1. `category` is one of `technical`, `business`, `account`, `leave`, or `device`.
2. `status` is `done` or `in-progress`, and `done` is used only for a supported known standard fix; otherwise the status is `in-progress`.
3. `resolver` exactly matches `reviewerEmail`.
4. `resolverNote` is non-empty Vietnamese text and contains at most 2000 characters.
5. `aiSuggestion` is English, contains at most 4000 characters, has exactly the three required lines, uses the ticket's stored category as `<old>`, has one valid confidence value (`high`, `medium`, or `low`), and contains one to three reasoning sentences.
6. The `Rule:` line is a real Rules_Space `file#section` citation that supports the proposal, not `built-in guide` or an invented anchor.
7. Every factual statement in `resolverNote` and `aiSuggestion` is supported by the retrieved ticket; missing evidence is stated as unknown rather than guessed.

Keep **Max retries: 2**. On a validation failure, correct the proposal using the same ticket and the Space rules. If output is still invalid after the retries, fail the agent step and do not call `updateTicket`.

### 4. Preserve per-write approval

Keep Step 3's `updateTicket` action and its editable form for `status`, `category`, `resolver`, `resolverNote`, and `aiSuggestion`.

- Every `updateTicket` call must pause with **Needs input**, show the complete form, and wait for explicit reviewer approval. The reviewer may edit any field before approving.
- Do not auto-approve the action, and do not let Smart Approvals bypass the pause. This applies to every write, including each item of a batch run; one approval never covers another ticket's write.
- On denial, do not call `updateTicket`, do not retry or substitute another write, and report that the ticket is unchanged.
- A 404 from `getTicket` still stops that ticket's processing with the not-found message and no write.

### 5. Test and republish

Review the changed agent-step capabilities and instructions, then run the flow once on a known ticket before publishing. Check that the proposal cites a real Space rule and that the approval pause still appears before any write. Also run the deny path and confirm the ticket is unchanged. These are checks to perform in Quick; do not treat the prompt itself as evidence that they have run.

When the checks are satisfactory, save and **publish** a new version of the flow. The published version is what a routine uses, so republishing is required before scheduled runs can use the Space-backed suggestions.