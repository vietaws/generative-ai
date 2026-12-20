import {
  AdminGetUserCommand,
  CognitoIdentityProviderClient,
  DescribeUserPoolClientCommand
} from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { createDynamoRepositories } from './repo-dynamodb.mjs';
import { createQuickSetup } from './quick-setup.mjs';
import { createRouter } from './router.mjs';
import { createEmailLookup } from './user-directory.mjs';

const ticketsTable = process.env.TICKETS_TABLE;
const countersTable = process.env.COUNTERS_TABLE;

if (!ticketsTable || !countersTable) {
  throw new Error('TICKETS_TABLE and COUNTERS_TABLE environment variables are required');
}

// Keep this allowlist non-secret. The Quick client secret is retrieved from
// Cognito only when the authenticated secret operation is requested.
const quickEnvironment = {
  WEB_CLIENT_ID: process.env.WEB_CLIENT_ID,
  QUICK_CLIENT_ID: process.env.QUICK_CLIENT_ID,
  QUICK_USER_POOL_ID: process.env.QUICK_USER_POOL_ID,
  QUICK_API_URL: process.env.QUICK_API_URL,
  COGNITO_DOMAIN_URL: process.env.COGNITO_DOMAIN_URL,
  OAUTH_AUTHORIZE_URL: process.env.OAUTH_AUTHORIZE_URL,
  OAUTH_TOKEN_URL: process.env.OAUTH_TOKEN_URL,
  QUICK_REDIRECT_URLS: process.env.QUICK_REDIRECT_URLS
};

const client = new DynamoDBClient({});
const { tickets, counters } = createDynamoRepositories({ client, ticketsTable, countersTable });

const cognitoClient = new CognitoIdentityProviderClient({});
const describeUserPoolClient = (input) => cognitoClient.send(
  new DescribeUserPoolClientCommand(input)
);
const quickSetup = createQuickSetup({ env: quickEnvironment, describeUserPoolClient });
// Client IDs are not secrets. They decide the ticket's channel (web, quick,
// onex) and, with the scope, whether an M2M token is OneX Agent.
const clients = {
  web: process.env.WEB_CLIENT_ID,
  quick: process.env.QUICK_CLIENT_ID,
  onexConnector: process.env.ONEX_CONNECTOR_CLIENT_ID,
  onexScope: process.env.ONEX_AGENT_SCOPE,
  onexUserConnector: process.env.ONEX_USER_CONNECTOR_CLIENT_ID,
  onexUi: process.env.ONEX_UI_CLIENT_ID
};
// Email of the signed-in user behind a OneX user-connector access token (L4).
const lookupEmail = createEmailLookup({
  adminGetUser: (input) => cognitoClient.send(new AdminGetUserCommand(input)),
  userPoolId: process.env.USER_POOL_ID
});
const router = createRouter({
  tickets,
  counters,
  quickSetup,
  webClientId: quickEnvironment.WEB_CLIENT_ID,
  clients,
  lookupEmail
});

export const handler = (event) => router.handle(event);
