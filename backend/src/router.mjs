import {
  applyPatch,
  buildNewTicket,
  filterTickets,
  formatTicketId,
  parseTicketId,
  sortByCreatedDesc,
  validateCreate,
  validateListQuery,
  validatePatch,
  withComputed
} from './domain.mjs';
import { isWebSession } from './quick-setup.mjs';
import { NotFoundError } from './repo.mjs';

const JSON_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store'
});

const SETUP_ROUTES = new Set([
  'GET /quick/config',
  'GET /quick/openapi.json',
  'GET /quick/config/secret'
]);

const OPENAPI_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Content-Disposition': 'attachment; filename="ticket-api.openapi.json"',
  'Cache-Control': 'no-store'
});

function response(statusCode, body, extraHeaders) {
  return {
    statusCode,
    headers: extraHeaders === undefined ? JSON_HEADERS : { ...JSON_HEADERS, ...extraHeaders },
    body: JSON.stringify(body)
  };
}

function errorResponse(statusCode, error, field) {
  const body = { error };
  if (field !== undefined) body.field = field;
  return response(statusCode, body);
}

// Log only a fixed error category. Raw errors can contain request headers,
// tokens, secrets, or a complete secret-bearing response body.
function loggableErrorType(error) {
  if (error instanceof TypeError) return 'TypeError';
  if (error instanceof RangeError) return 'RangeError';
  if (error?.code === 'CONFIGURATION_ERROR') return 'ConfigurationError';
  return 'Error';
}

// OneX Agent (module 04 of bedrock-agentcore/) calls the API through
// AgentCore Gateway with an M2M access token from the onex-connector app
// client (client credentials grant). Such a token has no email or username,
// so it is accepted only when both its client_id and its custom scope match
// the configured values. API Gateway has already verified the signature,
// issuer, expiry and that client_id is in the authorizer audience.
export const AGENT_ACTOR = 'onex-agent';
export const CHANNELS = Object.freeze({ web: 'web', quick: 'quick', onex: 'onex', unknown: 'unknown' });

function nonEmptyString(value) {
  return typeof value === 'string' && value.length > 0;
}

function tokenScopes(claims) {
  return typeof claims?.scope === 'string' ? claims.scope.split(' ').filter(Boolean) : [];
}

function isAgentToken(claims, clients) {
  return claims?.token_use === 'access'
    && nonEmptyString(clients?.onexConnector)
    && claims.client_id === clients.onexConnector
    && nonEmptyString(clients?.onexScope)
    && tokenScopes(claims).includes(clients.onexScope);
}

// OneX Agent module 06: AgentCore Gateway calls the API with the signed-in
// user's own access token, issued to the onex-user-connector client
// (authorization code grant, stored per user in the AgentCore Identity token
// vault). Access tokens have no email claim, so the email is looked up from
// the verified username (L4). Only this client gets the lookup, so web and
// Quick tokens keep their behaviour.
function isUserConnectorToken(claims, clients) {
  return claims?.token_use === 'access'
    && nonEmptyString(clients?.onexUserConnector)
    && claims.client_id === clients.onexUserConnector;
}

async function callerIdentity(event, clients, lookupEmail) {
  const claims = event?.requestContext?.authorizer?.jwt?.claims;
  let email = typeof claims?.email === 'string' && claims.email.length > 0 ? claims.email : null;
  const username = typeof claims?.username === 'string' && claims.username.length > 0 ? claims.username : null;
  if (email === null && username === null) {
    return isAgentToken(claims, clients) ? { email: null, subject: AGENT_ACTOR, agent: true } : null;
  }
  if (email === null && isUserConnectorToken(claims, clients) && typeof lookupEmail === 'function') {
    try {
      email = await lookupEmail(username);
    } catch (error) {
      // Without an email the request continues as before: reads work, creates get 401.
      console.error('User email lookup failed', { errorType: loggableErrorType(error) });
      email = null;
    }
  }
  return { email, subject: email ?? username, agent: false };
}

// Which client the token was issued to: client_id in access tokens, aud in ID
// tokens. Derived from verified claims only, never from the request body.
export function channelFor(claims, clients) {
  const clientId = claims?.token_use === 'id' ? claims?.aud : claims?.client_id;
  if (!nonEmptyString(clientId)) return CHANNELS.unknown;
  if (clientId === clients?.web) return CHANNELS.web;
  if (clientId === clients?.quick) return CHANNELS.quick;
  if (clientId === clients?.onexConnector) return CHANNELS.onex;
  if (clientId === clients?.onexUserConnector) return CHANNELS.onex;
  // OneX Agent module 08 (L7): the OneX Browser tools drive this website in
  // AgentCore Browser with the signed-in user's onex-ui ID token.
  if (clientId === clients?.onexUi) return CHANNELS.onex;
  return CHANNELS.unknown;
}

function parseBody(event) {
  if (typeof event.body !== 'string') return { ok: false };
  try {
    const text = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function ticketIdFrom(event) {
  return parseTicketId(event?.pathParameters?.id);
}

export function createRouter({ tickets, counters, quickSetup, webClientId, clients, lookupEmail, clock = () => new Date().toISOString() }) {
  const setupWebClientId = webClientId ?? quickSetup?.webClientId ?? process.env.WEB_CLIENT_ID;

  async function handle(event) {
    try {
      const claims = event?.requestContext?.authorizer?.jwt?.claims;
      const identity = await callerIdentity(event, clients, lookupEmail);
      if (!identity) return errorResponse(401, 'UNAUTHORIZED');
      const channel = channelFor(claims, clients);

      // Setup operations require a Web_Client ID token in addition to the
      // caller identity required by every existing route.
      if (SETUP_ROUTES.has(event.routeKey) && !isWebSession(claims, setupWebClientId)) {
        return errorResponse(403, 'FORBIDDEN');
      }

      switch (event.routeKey) {
        case 'GET /quick/config':
          return response(200, quickSetup.getPublicConfig());
        case 'GET /quick/openapi.json':
          return response(200, quickSetup.getOpenApiDocument(), OPENAPI_HEADERS);
        case 'GET /quick/config/secret': {
          const clientSecret = await quickSetup.getClientSecret();
          if (typeof clientSecret !== 'string' || clientSecret.length === 0) {
            return errorResponse(503, 'SECRET_UNAVAILABLE');
          }
          return response(200, { clientSecret });
        }
        case 'GET /tickets': {
          const validation = validateListQuery(event.queryStringParameters);
          if (!validation.ok) return errorResponse(400, validation.error, validation.field);
          const items = filterTickets(sortByCreatedDesc(await tickets.list()), validation.value)
            .map((ticket) => withComputed(ticket, clock()));
          return response(200, { items });
        }
        case 'POST /tickets': {
          if (identity.email === null && !identity.agent) return errorResponse(401, 'UNAUTHORIZED');
          const body = parseBody(event);
          if (!body.ok) return errorResponse(400, 'INVALID_JSON');
          const validation = validateCreate(body.value);
          if (!validation.ok) return errorResponse(400, validation.error, validation.field);

          const now = clock();
          const { first } = await counters.reserve(1);
          const ticket = buildNewTicket({
            seq: first,
            input: validation.value,
            createdBy: identity.agent ? AGENT_ACTOR : identity.email,
            now,
            source: channel === CHANNELS.onex ? 'agent' : 'manual',
            channel
          });
          await tickets.create(ticket);
          return response(201, withComputed(ticket, now));
        }
        case 'GET /tickets/{id}': {
          const ticketId = ticketIdFrom(event);
          if (ticketId === null) return errorResponse(404, 'NOT_FOUND');
          const ticket = await tickets.get(formatTicketId(ticketId));
          if (!ticket) return errorResponse(404, 'NOT_FOUND');
          return response(200, withComputed(ticket, clock()));
        }
        case 'PATCH /tickets/{id}': {
          const ticketId = ticketIdFrom(event);
          if (ticketId === null) return errorResponse(404, 'NOT_FOUND');
          const body = parseBody(event);
          if (!body.ok) return errorResponse(400, 'INVALID_JSON');
          const validation = validatePatch(body.value);
          if (!validation.ok) return errorResponse(400, validation.error, validation.field);

          const existing = await tickets.get(formatTicketId(ticketId));
          if (!existing) return errorResponse(404, 'NOT_FOUND');
          const now = clock();
          const updated = applyPatch(existing, validation.value, now, {
            updatedBy: identity.subject,
            updatedChannel: channel
          });
          const saved = await tickets.update(existing.ticketId, updated);
          return response(200, withComputed(saved, now));
        }
        default:
          return errorResponse(404, 'NOT_FOUND');
      }
    } catch (error) {
      if (error instanceof NotFoundError || error?.code === 'NOT_FOUND') {
        return errorResponse(404, 'NOT_FOUND');
      }
      console.error('Ticket API request failed', { errorType: loggableErrorType(error) });
      return errorResponse(500, 'INTERNAL');
    }
  }

  return { handle };
}
