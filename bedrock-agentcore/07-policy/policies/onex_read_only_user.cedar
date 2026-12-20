// onex_read_only_user: one user (aws@cloud.vn in the demo) may only read tickets through OneX.
// The principal is the Cognito sub of the user's access token.
// The Gateway also hides the two write tools from this user's tool list.
forbid (
  principal == AgentCore::OAuthUser::"${READ_ONLY_SUB}",
  action in [
    AgentCore::Action::"TicketApi___createTicket",
    AgentCore::Action::"TicketApi___updateTicket"
  ],
  resource == AgentCore::Gateway::"${GATEWAY_ARN}"
);
