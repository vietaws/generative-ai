#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DynamoCounterRepo } from '../../backend/src/repo-dynamodb.mjs';
import { writeAll } from './batch.mjs';
import { assignIds, createRng, generateTickets } from './generator.mjs';

const USAGE = `Usage: node seed.mjs --tickets-table <name> --counters-table <name> --region <region> [--count 30] [--dry-run]

Options:
  --count N       Number of tickets to generate (1-500, default 30)
  --dry-run       Print generated tickets without any AWS calls
  --help          Show this help`;

export function parseArgs(argv) {
  const options = {
    ticketsTable: undefined,
    countersTable: undefined,
    region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'ap-southeast-1',
    count: 30,
    dryRun: false,
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--dry-run') {
      options.dryRun = true;
    } else if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (['--tickets-table', '--counters-table', '--region', '--count'].includes(argument)) {
      if (index + 1 >= argv.length) throw new Error(`${argument} requires a value`);
      const value = argv[++index];
      if (argument === '--tickets-table') options.ticketsTable = value;
      if (argument === '--counters-table') options.countersTable = value;
      if (argument === '--region') options.region = value;
      if (argument === '--count') {
        const count = Number(value);
        if (!Number.isInteger(count) || count < 1 || count > 500) {
          throw new Error('--count must be an integer from 1 to 500');
        }
        options.count = count;
      }
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  if (!options.help && !options.dryRun && (!options.ticketsTable || !options.countersTable)) {
    throw new Error('--tickets-table and --counters-table are required unless --dry-run is used');
  }
  return options;
}

export function summarize(tickets) {
  const countBy = (field) => tickets.reduce((counts, ticket) => {
    counts[ticket[field]] = (counts[ticket[field]] ?? 0) + 1;
    return counts;
  }, {});
  return {
    count: tickets.length,
    firstId: tickets[0]?.ticketId ?? '',
    lastId: tickets.at(-1)?.ticketId ?? '',
    status: countBy('status'),
    category: countBy('category')
  };
}

function printSummary(tickets, dryRun) {
  const summary = summarize(tickets);
  const status = Object.entries(summary.status).map(([key, value]) => `${key}=${value}`).join(', ');
  const category = Object.entries(summary.category).map(([key, value]) => `${key}=${value}`).join(', ');
  console.log(`${dryRun ? 'Dry run: ' : 'Added '}${summary.count} ticket(s)`);
  console.log(`Ticket_ID range: ${summary.firstId}..${summary.lastId}`);
  console.log(`Status: ${status}`);
  console.log(`Category: ${category}`);
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  if (options.help) {
    console.log(USAGE);
    return;
  }

  const templates = JSON.parse(readFileSync(new URL('./templates.vi.json', import.meta.url), 'utf8'));
  const generated = generateTickets(options.count, {
    now: new Date(),
    rng: createRng(),
    templates
  });

  if (options.dryRun) {
    const preview = generated.map((ticket, index) => ({ ...ticket, ticketId: `DRYRUN-${index + 1}` }));
    console.log(JSON.stringify(preview, null, 2));
    printSummary(preview, true);
    return;
  }

  const documentClient = DynamoDBDocumentClient.from(new DynamoDBClient({ region: options.region }));
  const counters = new DynamoCounterRepo({ client: documentClient, tableName: options.countersTable });
  const { first } = await counters.reserve(options.count);
  const tickets = assignIds(generated, first);
  await writeAll(documentClient, options.ticketsTable, tickets);
  printSummary(tickets, false);
}

const entryPoint = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;
if (entryPoint === import.meta.url) {
  main().catch((error) => {
    console.error(`[seed] ERROR: ${error.message}`);
    process.exitCode = 1;
  });
}
