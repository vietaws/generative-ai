// onex_write_tickets: signed-in users may create and update tickets through OneX.
// A matching forbid (onex_done_needs_note, onex_read_only_user) still wins.
permit (
  principal is AgentCore::OAuthUser,
  action in [
    AgentCore::Action::"TicketApi___createTicket",
    AgentCore::Action::"TicketApi___updateTicket"
  ],
  resource == AgentCore::Gateway::"${GATEWAY_ARN}"
);
