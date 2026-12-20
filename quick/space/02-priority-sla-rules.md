# Priority and SLA Rules

These rules apply to the agriculture and food manufacturing demo. Use only the priority values `high`, `medium`, and `low`. Do not invent additional priority labels or encode urgency in `status`.

The only status values are `open`, `in-progress`, and `done`. `isOverdue` is calculated when a ticket is read; it is not a status and is not stored as a ticket status.

## SLA by priority

`dueAt` is calculated from `createdAt` plus the priority's SLA. The hours are elapsed clock hours, including nights and weekends; the Ticket_System does not calculate a business-hours calendar.

| Priority | SLA hours | `dueAt` calculation | Typical use in this demo |
|---|---:|---|---|
| `high` | 4 | `createdAt` + 4 hours | Actual or imminent food-safety exposure, a cold-chain excursion, serious safety risk, or an operational failure with broad or time-sensitive impact |
| `medium` | 24 | `createdAt` + 24 hours | Standard operational, access, documentation, leave, or device work that needs timely handling but has no evidence for `high` impact |
| `low` | 72 | `createdAt` + 72 hours | Routine requests with limited operational effect, an available workaround, and no product-safety or compliance deadline at risk |

Examples:

- A ticket created at `2026-12-16T00:00:00.000Z` with `high` priority is due at `2026-12-16T04:00:00.000Z`.
- A `medium` ticket created at the same time is due at `2026-12-17T00:00:00.000Z`.
- A `low` ticket created at the same time is due at `2026-12-19T00:00:00.000Z`.

The SLA is a response/resolution target represented by `dueAt`; it does not prove that work has started or that product is safe to release. Category does not determine priority by itself. A routine `technical` request can be `low`, while a `business` request involving an imminent food-safety or export hold can warrant a `high` recommendation.

## Overdue rule

A ticket is overdue only when both conditions are true:

1. The current time is strictly later than `dueAt` (`now > dueAt`).
2. Its status is not `done`.

Therefore:

- At exactly `dueAt`, the ticket is not yet overdue.
- An `open` or `in-progress` ticket becomes overdue immediately after `dueAt`.
- A `done` ticket is never reported as overdue, even when `dueAt` is in the past.
- Leaving a note, escalating, or changing category does not change `dueAt` and does not clear overdue.
- Changing a ticket from `done` back to `open` or `in-progress` makes the overdue calculation apply again; the API also removes `resolvedAt` when status leaves `done`.

For triage, use the returned `dueAt` and `isOverdue` values rather than recalculating from a guessed time zone. Report the actual `createdAt`, `dueAt`, status, and elapsed delay when escalating. Do not mark a ticket `done` just to remove it from an overdue list.

## Priority assessment and recommendations

Assess priority from evidence of impact and time sensitivity, not from the words used by the requester alone. Consider consumer safety, regulatory or certification exposure, product at risk, affected sites and lines, availability of a safe workaround, and the existing `dueAt`.

| Evidence in the ticket | Recommended priority | Required handling |
|---|---|---|
| Suspected contamination, allergen or labeling exposure, an unassessed cold-chain excursion, a serious safety hazard, or an incident threatening multiple sites or imminent shipment release | `high` | Escalate immediately under `04-escalation-rules.md`; keep the ticket `in-progress` while assessment or containment is incomplete |
| A single-site operational issue, normal access request, document gap, absence, or device request with limited impact or a controlled workaround | `medium` | Use the relevant playbook and work toward the existing `dueAt` |
| Routine supply, administrative, or maintenance work with no immediate operational, product-safety, or deadline impact | `low` | Schedule through the normal queue and retain the 72-hour SLA unless an authorized process decides otherwise |

Recommend a different priority only when ticket evidence supports it. Explain the impact, the recommended value (`high`, `medium`, or `low`), and the reason in `aiSuggestion`. Do not downgrade merely because a ticket is old, inconvenient, or already overdue. Do not claim that a recommendation changes the SLA.

For a `high` ticket that is already overdue, keep the original SLA facts in the suggestion and escalate under `04-escalation-rules.md#overdue-high-priority-ticket`. For any other overdue ticket, identify the current owner and remaining work rather than silently accepting the breach.

## API priority immutability

**Priority cannot be changed through the Ticket_API.** A `PATCH /tickets/{id}` request containing `priority` is rejected with `UNKNOWN_FIELD`; `dueAt`, `createdAt`, and `isOverdue` are not patchable fields either.

The API accepts only these patch fields:

- `status`: `open`, `in-progress`, or `done`
- `category`: `technical`, `business`, `account`, `leave`, or `device`
- `resolver`: a valid email address or an empty string
- `resolverNote`: a string of at most 2000 characters
- `aiSuggestion`: a string of at most 4000 characters

Never include `priority`, `dueAt`, `createdAt`, or other ticket properties in an update. A priority recommendation belongs in `aiSuggestion` for human review; it is not an applied priority change. Any real priority correction requires an authorized process outside this API, and this API will not recalculate the existing `dueAt`.

## Output field limits

Keep the human note and AI explanation within the API contract:

| Field | Limit | Required content |
|---|---:|---|
| `resolverNote` | 2000 characters | Vietnamese, factual account of checks, actions, current state, owner, and next step |
| `aiSuggestion` | 4000 characters | Category, confidence, concise reasoning, and the rule citation in `file#section` form |

Do not use either field to claim an unperformed action or an unapproved priority change. If content would exceed a limit, shorten it while preserving evidence, risk, ownership, and the next step. A non-string value or a value over the limit is rejected by the API.