// onex_read_tickets: every signed-in Ticket App user may read tickets through OneX.
// Without a permit, the policy engine denies by default.
permit (
  principal is AgentCore::OAuthUser,
  action in [
    AgentCore::Action::"TicketApi___listTickets",
    AgentCore::Action::"TicketApi___getTicket"
  ],
  resource == AgentCore::Gateway::"${GATEWAY_ARN}"
);
