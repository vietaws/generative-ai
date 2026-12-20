import { BatchWriteCommand } from '@aws-sdk/lib-dynamodb';

function sleep(milliseconds) {
  if (milliseconds <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export function chunk(items, size = 25) {
  if (!Number.isInteger(size) || size < 1 || size > 25) {
    throw new RangeError('Batch size must be an integer from 1 to 25');
  }
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

export async function writeAll(client, table, items, { maxAttempts = 6, baseDelayMs = 100 } = {}) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new RangeError('maxAttempts must be a positive integer');
  }
  let written = 0;

  for (const batch of chunk(items, 25)) {
    let pending = batch;
    let attempt = 0;

    while (pending.length > 0) {
      if (attempt >= maxAttempts) {
        throw new Error(`Failed to write ${pending.length} ticket(s) to ${table} after ${maxAttempts} attempts`);
      }
      if (attempt > 0) {
        const exponential = Math.min(5000, baseDelayMs * 2 ** (attempt - 1));
        const jitter = Math.floor(Math.random() * (baseDelayMs + 1));
        await sleep(exponential + jitter);
      }

      const result = await client.send(new BatchWriteCommand({
        RequestItems: {
          [table]: pending.map((item) => ({ PutRequest: { Item: item } }))
        }
      }));
      pending = result.UnprocessedItems?.[table] ?? [];
      attempt += 1;
    }
    written += batch.length;
  }

  return written;
}
