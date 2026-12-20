import assert from 'node:assert/strict';
import test from 'node:test';
import { buildOpenApi } from '../lib/openapi.mjs';
import { validateQuickOpenApi } from '../lib/openapi-rules.mjs';

const STACK_OUTPUTS = Object.freeze({
  apiUrl: 'https://api.demo.example.com',
  authorizeUrl: 'https://ticket-demo.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize',
  tokenUrl: 'https://ticket-demo.auth.ap-southeast-1.amazoncognito.com/oauth2/token'
});
const UPDATE_FIELDS = Object.freeze(['status', 'category', 'resolver', 'resolverNote', 'aiSuggestion']);

function makeSpec() {
  return buildOpenApi(STACK_OUTPUTS);
}

function updateOperation(spec) {
  return spec.paths['/tickets/{id}'].patch;
}

function assertViolation(spec, expectedFragment) {
  const violations = validateQuickOpenApi(spec);
  assert.ok(
    violations.some((violation) => violation.includes(expectedFragment)),
    `Expected a violation containing ${JSON.stringify(expectedFragment)}. Received:\n${violations.join('\n')}`
  );
}

// Validates: Requirements 7.3, 7.8
test('generated spec contains exactly listTickets, getTicket, and updateTicket, with no POST', () => {
  const spec = makeSpec();
  const operations = [];

  for (const [path, pathItem] of Object.entries(spec.paths)) {
    for (const [method, operation] of Object.entries(pathItem)) {
      operations.push({ path, method, operationId: operation.operationId });
    }
  }

  assert.deepEqual(operations, [
    { path: '/tickets', method: 'get', operationId: 'listTickets' },
    { path: '/tickets/{id}', method: 'get', operationId: 'getTicket' },
    { path: '/tickets/{id}', method: 'patch', operationId: 'updateTicket' }
  ]);
  assert.equal(Object.hasOwn(spec.paths['/tickets'], 'post'), false);
  assert.deepEqual(validateQuickOpenApi(spec), []);
});

test('validator rule 1 rejects an invalid version and missing required sections', () => {
  const invalidVersion = makeSpec();
  invalidVersion.openapi = '3.0';
  assertViolation(invalidVersion, 'The openapi version must match 3.<minor>.<patch>.');

  const missingInfo = makeSpec();
  delete missingInfo.info;
  assertViolation(missingInfo, 'The info section is required and must be an object.');

  const missingServers = makeSpec();
  delete missingServers.servers;
  assertViolation(missingServers, 'The servers section is required and must contain at least one server.');

  const missingPaths = makeSpec();
  delete missingPaths.paths;
  assertViolation(missingPaths, 'The paths section is required and must be an object.');
});

test('validator rule 2 rejects operation counts outside 1-100', () => {
  const noOperations = makeSpec();
  noOperations.paths = {};
  assertViolation(noOperations, 'must contain 1-100 operations; found 0.');

  const tooManyOperations = makeSpec();
  for (let index = 0; index < 100; index += 1) {
    tooManyOperations.paths[`/extra-${index}`] = {
      get: { operationId: `extra${index}`, description: 'Extra test operation.' }
    };
  }
  assertViolation(tooManyOperations, 'must contain 1-100 operations; found 103.');
});

test('validator rule 3 rejects a path that does not match the Quick path pattern', () => {
  const spec = makeSpec();
  spec.paths.tickets = spec.paths['/tickets'];
  delete spec.paths['/tickets'];

  assertViolation(spec, 'Path "tickets" must match ^/[^/]*(/[^/]*)*$.');
});

test('validator rule 4 rejects invalid and duplicate operation IDs', () => {
  const invalidId = makeSpec();
  invalidId.paths['/tickets'].get.operationId = 'list/tickets';
  assertViolation(invalidId, 'has an invalid operationId; it must match ^[a-zA-Z0-9_ ]{1,256}$.');

  const duplicateId = makeSpec();
  duplicateId.paths['/tickets/{id}'].get.operationId = 'listTickets';
  assertViolation(duplicateId, 'has duplicate operationId "listTickets".');
});

test('validator rule 5 rejects missing or empty operation and parameter descriptions', () => {
  const missingOperationDescription = makeSpec();
  delete missingOperationDescription.paths['/tickets'].get.description;
  assertViolation(
    missingOperationDescription,
    'listTickets GET /tickets description must be a non-empty string of 1-5000 characters.'
  );

  const emptyParameterDescription = makeSpec();
  emptyParameterDescription.paths['/tickets'].get.parameters[0].description = '';
  assertViolation(
    emptyParameterDescription,
    'listTickets GET /tickets parameter[0] description must be a non-empty string of 1-5000 characters.'
  );

  const emptyPathParameterDescription = makeSpec();
  emptyPathParameterDescription.paths['/tickets'].parameters = [{ description: '' }];
  assertViolation(
    emptyPathParameterDescription,
    'GET /tickets parameter[0] description must be a non-empty string of 1-5000 characters.'
  );

  const emptyComponentDescription = makeSpec();
  emptyComponentDescription.components.parameters = { shared: { description: '' } };
  assertViolation(
    emptyComponentDescription,
    'Component parameter "shared" description must be a non-empty string of 1-5000 characters.'
  );
});

test('validator rule 6 rejects non-JSON request and response content types', () => {
  const request = makeSpec();
  updateOperation(request).requestBody.content['text/plain'] = { schema: { type: 'string' } };
  assertViolation(request, 'request body uses content type "text/plain"; only application/json is allowed.');

  const response = makeSpec();
  response.paths['/tickets/{id}'].get.responses[200].content['application/xml'] = {};
  assertViolation(response, 'response 200 uses content type "application/xml"; only application/json is allowed.');
});

test('validator rule 7 rejects array types and every forbidden composition keyword', () => {
  const arrayType = makeSpec();
  arrayType.paths['/tickets'].get.responses[200].content['application/json'].schema.properties.items.type = 'array';
  assertViolation(arrayType, 'uses the forbidden type: array.');

  for (const keyword of ['allOf', 'oneOf', 'anyOf', 'not', '$ref']) {
    const spec = makeSpec();
    spec.info[keyword] = {};
    assertViolation(spec, `uses the forbidden construct "${keyword}".`);
  }
});

test('validator rule 8 rejects a serialized specification larger than 1 MiB', () => {
  const spec = makeSpec();
  spec.info.description = 'x'.repeat(1_048_576);

  assertViolation(spec, 'must not exceed 1 MiB (1048576 bytes).');
});

test('validator rule 9 rejects invalid OAuth security schemes and accepts supported alternatives', () => {
  const wrongType = makeSpec();
  wrongType.components.securitySchemes.cognito.type = 'http';
  assertViolation(wrongType, 'must be oauth2 with an authorizationCode or clientCredentials flow, or apiKey.');

  const missingFlow = makeSpec();
  delete missingFlow.components.securitySchemes.cognito.flows;
  assertViolation(missingFlow, 'must define an authorizationCode or clientCredentials flow.');

  const missingAuthorizationUrl = makeSpec();
  delete missingAuthorizationUrl.components.securitySchemes.cognito.flows.authorizationCode.authorizationUrl;
  assertViolation(missingAuthorizationUrl, 'authorizationCode flow must define authorizationUrl.');

  const missingTokenUrl = makeSpec();
  delete missingTokenUrl.components.securitySchemes.cognito.flows.authorizationCode.tokenUrl;
  assertViolation(missingTokenUrl, 'authorizationCode flow must define tokenUrl.');

  const missingScopes = makeSpec();
  missingScopes.components.securitySchemes.cognito.flows.authorizationCode.scopes = {};
  assertViolation(missingScopes, 'authorizationCode flow must define at least one OAuth scope.');

  const clientCredentials = makeSpec();
  clientCredentials.components.securitySchemes.cognito.flows = {
    clientCredentials: {
      tokenUrl: 'https://auth.example.com/oauth2/token',
      scopes: { 'tickets/read': 'Read tickets.' }
    }
  };
  assert.deepEqual(
    validateQuickOpenApi(clientCredentials).filter((violation) => violation.includes('Security scheme')),
    []
  );

  const apiKey = makeSpec();
  apiKey.components.securitySchemes = {
    apiKey: { type: 'apiKey', name: 'x-api-key', in: 'header' }
  };
  assert.deepEqual(
    validateQuickOpenApi(apiKey).filter((violation) => violation.includes('Security scheme')),
    []
  );
});

test('validator rule 10 rejects missing or invalid update operation type and form labels', () => {
  const missingOperationType = makeSpec();
  delete updateOperation(missingOperationType)['x-amzn-operation-type'];
  assertViolation(missingOperationType, 'must have x-amzn-operation-type: write.');

  const invalidOperationType = makeSpec();
  updateOperation(invalidOperationType)['x-amzn-operation-type'] = 'read';
  assertViolation(invalidOperationType, 'must have x-amzn-operation-type: write.');

  const missingUpdate = makeSpec();
  delete missingUpdate.paths['/tickets/{id}'].patch;
  assertViolation(missingUpdate, 'The updateTicket operation is required.');

  for (const field of UPDATE_FIELDS) {
    const missingLabel = makeSpec();
    delete updateOperation(missingLabel).requestBody.content['application/json'].schema.properties[field]['x-amzn-form-display-name'];
    assertViolation(
      missingLabel,
      `request-body property "${field}" must have a non-empty x-amzn-form-display-name label.`
    );

    const emptyLabel = makeSpec();
    updateOperation(emptyLabel).requestBody.content['application/json'].schema.properties[field]['x-amzn-form-display-name'] = '';
    assertViolation(
      emptyLabel,
      `request-body property "${field}" must have a non-empty x-amzn-form-display-name label.`
    );
  }
});