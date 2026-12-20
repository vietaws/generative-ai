const PATH_PATTERN = /^\/[^/]*(\/[^/]*)*$/;
const OPERATION_ID_PATTERN = /^[a-zA-Z0-9_ ]{1,256}$/;
const HTTP_METHODS = Object.freeze(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
const FORBIDDEN_KEYS = new Set(['allOf', 'oneOf', 'anyOf', 'not', '$ref']);
const UPDATE_FIELDS = Object.freeze(['status', 'category', 'resolver', 'resolverNote', 'aiSuggestion']);
const MAX_SPEC_BYTES = 1_048_576;

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function characterCount(value) {
  return [...value].length;
}

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function operationLabel(method, path, operation) {
  const id = hasText(operation?.operationId) ? operation.operationId : '(missing operationId)';
  return `${id} ${method.toUpperCase()} ${path}`;
}

function collectOperations(paths) {
  if (!isObject(paths)) return [];

  const operations = [];
  for (const [path, pathItem] of Object.entries(paths)) {
    if (!isObject(pathItem)) continue;
    for (const method of HTTP_METHODS) {
      if (!Object.hasOwn(pathItem, method) || !isObject(pathItem[method])) continue;
      operations.push({
        path,
        method,
        pathItem,
        operation: pathItem[method]
      });
    }
  }
  return operations;
}

function validateContentTypes(content, location, violations) {
  if (!isObject(content)) {
    violations.push(`${location} content must be an object keyed by media type.`);
    return;
  }

  for (const mediaType of Object.keys(content)) {
    if (mediaType !== 'application/json') {
      violations.push(`${location} uses content type "${mediaType}"; only application/json is allowed.`);
    }
  }
}

function validateDescription(owner, location, violations) {
  if (!isObject(owner)) {
    violations.push(`${location} must be an object with a description.`);
    return;
  }

  const description = owner.description;
  if (typeof description !== 'string' || !hasText(description) || characterCount(description) > 5000) {
    violations.push(`${location} description must be a non-empty string of 1-5000 characters.`);
  }
}

function validateParameters(parameters, location, violations) {
  if (parameters === undefined) return;
  if (!Array.isArray(parameters)) {
    violations.push(`${location} parameters must be an array.`);
    return;
  }

  parameters.forEach((parameter, index) => {
    validateDescription(parameter, `${location} parameter[${index}]`, violations);
  });
}

function validateOauthFlow(flowName, flow, schemeName, violations) {
  const location = `Security scheme "${schemeName}" ${flowName} flow`;
  if (!isObject(flow)) {
    violations.push(`${location} must be an object.`);
    return;
  }

  if (flowName === 'authorizationCode' && !hasText(flow.authorizationUrl)) {
    violations.push(`${location} must define authorizationUrl.`);
  }
  if (!hasText(flow.tokenUrl)) {
    violations.push(`${location} must define tokenUrl.`);
  }
  if (!isObject(flow.scopes) || Object.keys(flow.scopes).length === 0) {
    violations.push(`${location} must define at least one OAuth scope.`);
  }
}

function validateSecuritySchemes(spec, violations) {
  const schemes = spec.components?.securitySchemes;
  if (schemes === undefined) return;
  if (!isObject(schemes)) {
    violations.push('components.securitySchemes must be an object when present.');
    return;
  }

  for (const [schemeName, scheme] of Object.entries(schemes)) {
    const location = `Security scheme "${schemeName}"`;
    if (!isObject(scheme)) {
      violations.push(`${location} must be an object.`);
      continue;
    }

    if (scheme.type === 'apiKey') continue;

    if (scheme.type !== 'oauth2') {
      violations.push(`${location} must be oauth2 with an authorizationCode or clientCredentials flow, or apiKey.`);
      continue;
    }

    if (!isObject(scheme.flows)) {
      violations.push(`${location} must define an authorizationCode or clientCredentials flow.`);
      continue;
    }

    const supportedFlows = ['authorizationCode', 'clientCredentials']
      .filter((flowName) => Object.hasOwn(scheme.flows, flowName));
    if (supportedFlows.length === 0) {
      violations.push(`${location} must define an authorizationCode or clientCredentials flow.`);
      continue;
    }

    for (const flowName of supportedFlows) {
      validateOauthFlow(flowName, scheme.flows[flowName], schemeName, violations);
    }
  }
}

function validateForbiddenConstructs(spec, violations) {
  const visited = new WeakSet();

  function visit(node, path) {
    if (node === null || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      node.forEach((value, index) => visit(value, `${path}[${index}]`));
      return;
    }

    for (const [key, value] of Object.entries(node)) {
      const childPath = `${path}.${key}`;
      if (FORBIDDEN_KEYS.has(key)) {
        violations.push(`${childPath} uses the forbidden construct "${key}".`);
      }
      if (key === 'type' && value === 'array') {
        violations.push(`${childPath} uses the forbidden type: array.`);
      }
      visit(value, childPath);
    }
  }

  visit(spec, '$');
}

function validateSerializedSize(spec, violations) {
  let serialized;
  try {
    serialized = JSON.stringify(spec);
  } catch {
    violations.push('OpenAPI specification must be JSON-serializable.');
    return;
  }

  if (typeof serialized !== 'string') {
    violations.push('OpenAPI specification must be JSON-serializable.');
    return;
  }

  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > MAX_SPEC_BYTES) {
    violations.push(`Serialized OpenAPI specification is ${bytes} bytes; it must not exceed 1 MiB (${MAX_SPEC_BYTES} bytes).`);
  }
}

function validateUpdateTicket(operations, violations) {
  const updates = operations.filter(({ operation }) => operation.operationId === 'updateTicket');
  if (updates.length === 0) {
    violations.push('The updateTicket operation is required.');
    return;
  }

  for (const { method, path, operation } of updates) {
    const location = operationLabel(method, path, operation);
    if (operation['x-amzn-operation-type'] !== 'write') {
      violations.push(`${location} must have x-amzn-operation-type: write.`);
    }

    const properties = operation.requestBody?.content?.['application/json']?.schema?.properties;
    for (const field of UPDATE_FIELDS) {
      const property = isObject(properties) ? properties[field] : undefined;
      const label = isObject(property) ? property['x-amzn-form-display-name'] : undefined;
      if (!hasText(label)) {
        violations.push(`${location} request-body property "${field}" must have a non-empty x-amzn-form-display-name label.`);
      }
    }
  }
}

export function validateQuickOpenApi(spec) {
  if (!isObject(spec)) {
    return ['OpenAPI specification must be a JSON object.'];
  }

  const violations = [];

  if (typeof spec.openapi !== 'string' || !/^3\.\d+\.\d+$/.test(spec.openapi)) {
    violations.push('The openapi version must match 3.<minor>.<patch>.');
  }
  if (!isObject(spec.info)) {
    violations.push('The info section is required and must be an object.');
  }
  if (!Array.isArray(spec.servers) || spec.servers.length === 0) {
    violations.push('The servers section is required and must contain at least one server.');
  }
  if (!isObject(spec.paths)) {
    violations.push('The paths section is required and must be an object.');
  }

  const operations = collectOperations(spec.paths);
  if (operations.length < 1 || operations.length > 100) {
    violations.push(`The specification must contain 1-100 operations; found ${operations.length}.`);
  }

  if (isObject(spec.paths)) {
    for (const path of Object.keys(spec.paths)) {
      if (!PATH_PATTERN.test(path)) {
        violations.push(`Path "${path}" must match ^/[^/]*(/[^/]*)*$.`);
      }
    }
  }

  const operationIds = new Set();
  for (const { path, method, pathItem, operation } of operations) {
    const location = operationLabel(method, path, operation);

    if (typeof operation.operationId !== 'string' || !OPERATION_ID_PATTERN.test(operation.operationId)) {
      violations.push(`${location} has an invalid operationId; it must match ^[a-zA-Z0-9_ ]{1,256}$.`);
    } else if (operationIds.has(operation.operationId)) {
      violations.push(`${location} has duplicate operationId "${operation.operationId}".`);
    } else {
      operationIds.add(operation.operationId);
    }

    validateDescription(operation, location, violations);
    validateParameters(pathItem.parameters, `${method.toUpperCase()} ${path}`, violations);
    validateParameters(operation.parameters, location, violations);

    if (operation.requestBody !== undefined) {
      if (!isObject(operation.requestBody)) {
        violations.push(`${location} requestBody must be an object.`);
      } else if (operation.requestBody.content !== undefined) {
        validateContentTypes(operation.requestBody.content, `${location} request body`, violations);
      }
    }

    if (operation.responses !== undefined && !isObject(operation.responses)) {
      violations.push(`${location} responses must be an object.`);
    } else if (isObject(operation.responses)) {
      for (const [statusCode, response] of Object.entries(operation.responses)) {
        if (!isObject(response)) {
          violations.push(`${location} response ${statusCode} must be an object.`);
          continue;
        }
        if (response.content !== undefined) {
          validateContentTypes(response.content, `${location} response ${statusCode}`, violations);
        }
      }
    }
  }

  if (isObject(spec.components) && spec.components.parameters !== undefined) {
    if (!isObject(spec.components.parameters)) {
      violations.push('components.parameters must be an object when present.');
    } else {
      for (const [name, parameter] of Object.entries(spec.components.parameters)) {
        validateDescription(parameter, `Component parameter "${name}"`, violations);
      }
    }
  }

  validateForbiddenConstructs(spec, violations);
  validateSerializedSize(spec, violations);
  validateSecuritySchemes(spec, violations);
  validateUpdateTicket(operations, violations);

  return violations;
}
