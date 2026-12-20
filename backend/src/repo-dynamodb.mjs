import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { ConflictError, NotFoundError } from './repo.mjs';

const UPDATABLE_FIELDS = Object.freeze([
  'status',
  'resolver',
  'resolverNote',
  'category',
  'aiSuggestion',
  'updatedAt',
  'updatedBy',
  'updatedChannel'
]);

function conditionalFailure(error) {
  return error?.name === 'ConditionalCheckFailedException' || error?.code === 'ConditionalCheckFailedException';
}

export class DynamoTicketRepo {
  constructor({ client, tableName }) {
    this.client = client;
    this.tableName = tableName;
  }

  async list() {
    const items = [];
    let exclusiveStartKey;
    do {
      const input = { TableName: this.tableName };
      if (exclusiveStartKey !== undefined) input.ExclusiveStartKey = exclusiveStartKey;
      const page = await this.client.send(new ScanCommand(input));
      items.push(...(page.Items ?? []));
      exclusiveStartKey = page.LastEvaluatedKey;
    } while (exclusiveStartKey !== undefined);
    return items;
  }

  async get(ticketId) {
    const result = await this.client.send(new GetCommand({
      TableName: this.tableName,
      Key: { ticketId }
    }));
    return result.Item ?? null;
  }

  async create(ticket) {
    try {
      await this.client.send(new PutCommand({
        TableName: this.tableName,
        Item: ticket,
        ConditionExpression: 'attribute_not_exists(ticketId)'
      }));
    } catch (error) {
      if (conditionalFailure(error)) throw new ConflictError();
      throw error;
    }
  }

  // Writes every field a PATCH can change. Before module 04 only status,
  // resolver, resolverNote and updatedAt were saved, so category and
  // aiSuggestion were returned but lost (PLAN.md L6). Undefined values are
  // skipped: legacy items may lack a field and DynamoDB rejects undefined.
  async update(ticketId, ticket) {
    const names = {};
    const values = {};
    const assignments = [];
    for (const field of UPDATABLE_FIELDS) {
      if (ticket[field] === undefined) continue;
      names[`#${field}`] = field;
      values[`:${field}`] = ticket[field];
      assignments.push(`#${field} = :${field}`);
    }

    let updateExpression = `SET ${assignments.join(', ')}`;
    if (ticket.resolvedAt !== undefined) {
      names['#resolvedAt'] = 'resolvedAt';
      values[':resolvedAt'] = ticket.resolvedAt;
      updateExpression += ', #resolvedAt = :resolvedAt';
    } else {
      names['#resolvedAt'] = 'resolvedAt';
      updateExpression += ' REMOVE #resolvedAt';
    }

    try {
      const result = await this.client.send(new UpdateCommand({
        TableName: this.tableName,
        Key: { ticketId },
        UpdateExpression: updateExpression,
        ConditionExpression: 'attribute_exists(ticketId)',
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ReturnValues: 'ALL_NEW'
      }));
      return result.Attributes;
    } catch (error) {
      if (conditionalFailure(error)) throw new NotFoundError();
      throw error;
    }
  }
}

export class DynamoCounterRepo {
  constructor({ client, tableName }) {
    this.client = client;
    this.tableName = tableName;
  }

  async reserve(count) {
    if (!Number.isSafeInteger(count) || count < 1) {
      throw new RangeError('Counter reservation must be a positive integer');
    }
    const result = await this.client.send(new UpdateCommand({
      TableName: this.tableName,
      Key: { name: 'ticket' },
      UpdateExpression: 'ADD seq :count',
      ExpressionAttributeValues: { ':count': count },
      ReturnValues: 'UPDATED_NEW'
    }));
    const last = Number(result.Attributes?.seq);
    if (!Number.isSafeInteger(last) || last < count) {
      throw new Error('Counter returned an invalid sequence');
    }
    return { first: last - count + 1, last };
  }
}

export function createDynamoRepositories({ client, ticketsTable, countersTable }) {
  const documentClient = client ?? DynamoDBDocumentClient.from(new DynamoDBClient());
  return {
    tickets: new DynamoTicketRepo({ client: documentClient, tableName: ticketsTable }),
    counters: new DynamoCounterRepo({ client: documentClient, tableName: countersTable })
  };
}
