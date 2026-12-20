const API_VERSION = '1.0.0';
const OAUTH_SCOPES = Object.freeze(['openid', 'email', 'profile']);

function securityRequirements() {
  return [{ cognito: [...OAUTH_SCOPES] }];
}

function jsonContent(schema) {
  return { 'application/json': { schema } };
}

function ticketIdParameter() {
  return {
    name: 'id',
    in: 'path',
    required: true,
    description: 'Ticket identifier in the form TK-000001. Use a ticketId value returned by listTickets or getTicket.',
    schema: {
      type: 'string',
      pattern: '^TK-\\d{6,}$'
    }
  };
}

function ticketSchema() {
  return {
    type: 'object',
    description: 'A ticket with its workflow, ownership, triage, and computed overdue fields.',
    properties: {
      ticketId: {
        type: 'string',
        pattern: '^TK-\\d{6,}$',
        description: 'Unique ticket identifier, for example TK-000042.'
      },
      title: {
        type: 'string',
        description: 'Short summary of the issue reported by the requester.'
      },
      description: {
        type: 'string',
        description: 'Full issue description supplied when the ticket was created.'
      },
      category: {
        type: 'string',
        enum: ['technical', 'business', 'account', 'leave', 'device'],
        description: 'Triage category assigned to the ticket.'
      },
      priority: {
        type: 'string',
        enum: ['low', 'medium', 'high'],
        description: 'Priority used to calculate the response due time.'
      },
      status: {
        type: 'string',
        enum: ['open', 'in-progress', 'done'],
        description: 'Current workflow state of the ticket.'
      },
      createdAt: {
        type: 'string',
        format: 'date-time',
        description: 'ISO 8601 time at which the ticket was created.'
      },
      updatedAt: {
        type: 'string',
        format: 'date-time',
        description: 'ISO 8601 time at which the ticket was last updated.'
      },
      dueAt: {
        type: 'string',
        format: 'date-time',
        description: 'ISO 8601 response deadline calculated from priority and creation time.'
      },
      resolvedAt: {
        type: 'string',
        format: 'date-time',
        description: 'ISO 8601 time at which the ticket most recently entered done status. Omitted while the ticket is not done.'
      },
      createdBy: {
        type: 'string',
        description: 'Email address of the user who created the ticket.'
      },
      resolver: {
        type: 'string',
        description: 'Email address of the assigned resolver, or an empty string when unassigned.'
      },
      resolverNote: {
        type: 'string',
        maxLength: 2000,
        description: 'Human-reviewed resolution note, normally written in Vietnamese.'
      },
      aiSuggestion: {
        type: 'string',
        maxLength: 4000,
        description: 'AI-generated category, confidence, reasoning, and cited rule for reviewer consideration.'
      },
      source: {
        type: 'string',
        description: 'Channel that created the ticket, such as manual or seed.'
      },
      isOverdue: {
        type: 'boolean',
        description: 'True when the ticket is not done and its due time is earlier than the API server time.'
      }
    },
    required: [
      'ticketId',
      'title',
      'description',
      'category',
      'priority',
      'status',
      'createdAt',
      'updatedAt',
      'dueAt',
      'createdBy',
      'resolver',
      'resolverNote',
      'aiSuggestion',
      'source',
      'isOverdue'
    ]
  };
}

function errorSchema() {
  return {
    type: 'object',
    description: 'Error code and, for field validation failures, the field that caused the error.',
    properties: {
      error: {
        type: 'string',
        description: 'Machine-readable error code such as INVALID_ENUM, NOT_FOUND, or UNAUTHORIZED.'
      },
      field: {
        type: 'string',
        description: 'Name of the invalid request field when one is available.'
      }
    },
    required: ['error']
  };
}

function errorResponse(description) {
  return {
    description,
    content: jsonContent(errorSchema())
  };
}

function listTicketsOperation() {
  return {
    operationId: 'listTickets',
    description: 'Returns tickets newest first and can filter them by workflow status and limit the number returned. For triage, use status=open and limit=10 so the result stays within Quick step-output limits. Each entry in items has the ticket fields returned by getTicket.',
    security: securityRequirements(),
    parameters: [
      {
        name: 'status',
        in: 'query',
        required: false,
        description: 'Optional workflow status filter. Use open to select tickets awaiting triage, in-progress for active work, or done for resolved tickets.',
        schema: {
          type: 'string',
          enum: ['open', 'in-progress', 'done']
        }
      },
      {
        name: 'limit',
        in: 'query',
        required: false,
        description: 'Optional maximum number of tickets returned after newest-first sorting and status filtering. Use an integer from 1 through 100; use 10 for a triage batch.',
        schema: {
          type: 'integer',
          minimum: 1,
          maximum: 100
        }
      }
    ],
    responses: {
      200: {
        description: 'A newest-first collection of tickets matching the optional status filter and limit.',
        content: jsonContent({
          type: 'object',
          properties: {
            items: {
              description: 'Newest-first list of ticket objects with the fields returned by getTicket. The list is capped by the limit query parameter.'
            }
          },
          required: ['items']
        })
      },
      400: errorResponse('The status or limit query parameter is invalid.'),
      401: errorResponse('The caller is not authenticated.'),
      500: errorResponse('The Ticket API could not process the request.')
    }
  };
}

function getTicketOperation() {
  return {
    operationId: 'getTicket',
    description: 'Returns one complete ticket by its identifier, including category, status, priority, timestamps, resolver fields, AI suggestion, and overdue state. Use a ticketId obtained from listTickets before preparing a triage update.',
    security: securityRequirements(),
    parameters: [ticketIdParameter()],
    responses: {
      200: {
        description: 'The requested ticket.',
        content: jsonContent(ticketSchema())
      },
      401: errorResponse('The caller is not authenticated.'),
      404: errorResponse('No ticket exists with the supplied identifier.')
    }
  };
}

function updateTicketOperation() {
  return {
    operationId: 'updateTicket',
    description: 'Updates only the reviewable triage fields on one ticket: status, category, resolver, resolver note, and AI suggestion. Call getTicket first to inspect the current values. This is a write operation intended for human review and approval in Quick before submission.',
    'x-amzn-operation-type': 'write',
    security: securityRequirements(),
    parameters: [ticketIdParameter()],
    requestBody: {
      required: true,
      description: 'Flat set of triage fields to save on the ticket after reviewer approval. Every field is shown in the Quick review form.',
      content: jsonContent({
        type: 'object',
        description: 'Reviewable ticket fields. Omit none of these fields when submitting the triage result.',
        properties: {
          status: {
            type: 'string',
            enum: ['open', 'in-progress', 'done'],
            description: 'Reviewer-approved workflow status. Use done only when the resolution is complete; otherwise use in-progress.',
            'x-amzn-form-display-name': 'Status'
          },
          category: {
            type: 'string',
            enum: ['technical', 'business', 'account', 'leave', 'device'],
            description: 'Reviewer-approved category for the ticket.',
            'x-amzn-form-display-name': 'Category'
          },
          resolver: {
            type: 'string',
            description: 'Email address of the reviewer taking responsibility for the resolution, or an empty string to leave it unassigned.',
            'x-amzn-form-display-name': 'Resolver email'
          },
          resolverNote: {
            type: 'string',
            maxLength: 2000,
            description: 'Human-reviewed, actionable resolution note in Vietnamese, with at most 2000 characters.',
            'x-amzn-form-display-name': 'Resolution note (Vietnamese)'
          },
          aiSuggestion: {
            type: 'string',
            maxLength: 4000,
            description: 'AI-proposed category, confidence, reasoning, and cited rule retained for audit, with at most 4000 characters.',
            'x-amzn-form-display-name': 'AI suggestion'
          }
        },
        required: ['status', 'category', 'resolver', 'resolverNote', 'aiSuggestion'],
        additionalProperties: false
      })
    },
    responses: {
      200: {
        description: 'The ticket after the approved triage fields were saved.',
        content: jsonContent(ticketSchema())
      },
      400: errorResponse('The request body contains an invalid or unknown field.'),
      401: errorResponse('The caller is not authenticated.'),
      404: errorResponse('No ticket exists with the supplied identifier.'),
      500: errorResponse('The Ticket API could not process the request.')
    }
  };
}

export function buildOpenApi({ apiUrl, authorizeUrl, tokenUrl }) {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Ticket API',
      version: API_VERSION,
      description: 'OpenAPI connector for reading Ticket System tickets and submitting human-reviewed triage updates through OAuth 2.0.'
    },
    servers: [{ url: apiUrl }],
    security: securityRequirements(),
    components: {
      securitySchemes: {
        cognito: {
          type: 'oauth2',
          description: 'Amazon Cognito OAuth 2.0 authorization code flow. Each Quick user signs in individually and the connector sends that user’s access token to the Ticket API.',
          flows: {
            authorizationCode: {
              authorizationUrl: authorizeUrl,
              tokenUrl,
              scopes: {
                openid: 'Allows Quick to verify the signed-in user with OpenID Connect.',
                email: 'Requests the email scope from Amazon Cognito.',
                profile: 'Requests basic profile information for the signed-in user.'
              }
            }
          }
        }
      }
    },
    paths: {
      '/tickets': {
        get: listTicketsOperation()
      },
      '/tickets/{id}': {
        get: getTicketOperation(),
        patch: updateTicketOperation()
      }
    }
  };
}
