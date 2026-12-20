// onex_done_needs_note: no status done (Hoàn thành) without a resolution note in the same update.
// Cedar sees only this call's arguments, not the stored ticket, so the note
// must be sent together with the status change.
forbid (
  principal,
  action == AgentCore::Action::"TicketApi___updateTicket",
  resource == AgentCore::Gateway::"${GATEWAY_ARN}"
)
when { context.input has status && context.input.status == "done" }
unless { context.input has resolverNote && context.input.resolverNote != "" };
