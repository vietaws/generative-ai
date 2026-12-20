#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildOpenApi } from '../lib/openapi.mjs';
import { validateQuickOpenApi } from '../lib/openapi-rules.mjs';

const execFileAsync = promisify(execFile);

const DEFAULT_STACK_NAME = 'ticket-demo';
const DEFAULT_REGION = 'ap-southeast-1';
const STACK_NAME_PATTERN = /^[a-zA-Z][-a-zA-Z0-9]*$/;
const REGION_PATTERN = /^[a-z0-9][a-z0-9-]*$/i;
const STACK_OUTPUT_KEYS = Object.freeze(['ApiUrl', 'OAuthAuthorizeUrl', 'OAuthTokenUrl']);

export const OUTPUT_FILE = fileURLToPath(
  new URL('../generated/ticket-api.openapi.json', import.meta.url)
);

const USAGE = `Usage: node scripts/build-openapi.mjs [--stack-name <name>] [--region <region>]

Reads ApiUrl, OAuthAuthorizeUrl and OAuthTokenUrl from the CloudFormation
stack and writes quick/generated/ticket-api.openapi.json after validation.

Defaults:
  --stack-name  STACK_NAME environment variable, or ${DEFAULT_STACK_NAME}
  --region      AWS_REGION, then AWS_DEFAULT_REGION, or ${DEFAULT_REGION}`;

/**
 * Parse CLI arguments using the same defaults as scripts/lib/common.sh.
 *
 * @param {string[]} argv
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {{ stackName: string, region: string, help: boolean }}
 */
export function parseArgs(argv, env = process.env) {
  const options = {
    stackName: env.STACK_NAME || env.AWS_STACK_NAME || DEFAULT_STACK_NAME,
    region: env.AWS_REGION || env.AWS_DEFAULT_REGION || DEFAULT_REGION,
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (argument === '--stack-name' || argument === '--region') {
      if (index + 1 >= argv.length) {
        throw new Error(`${argument} requires a value`);
      }
      const value = argv[++index];
      if (argument === '--stack-name') {
        options.stackName = value;
      } else {
        options.region = value;
      }
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  if (!options.help && !STACK_NAME_PATTERN.test(options.stackName)) {
    throw new Error(`Invalid CloudFormation stack name: ${options.stackName}`);
  }
  if (!options.help && !REGION_PATTERN.test(options.region)) {
    throw new Error(`Invalid AWS region: ${options.region}`);
  }

  return options;
}

async function readStackOutput(key, { stackName, region }) {
  const query = `Stacks[0].Outputs[?OutputKey=='${key}'].OutputValue | [0]`;
  let stdout;

  try {
    ({ stdout } = await execFileAsync(
      'aws',
      [
        'cloudformation',
        'describe-stacks',
        '--stack-name',
        stackName,
        '--region',
        region,
        '--query',
        query,
        '--output',
        'text'
      ],
      {
        encoding: 'utf8',
        shell: false,
        windowsHide: true,
        maxBuffer: 1024 * 1024
      }
    ));
  } catch (error) {
    const detail = typeof error.stderr === 'string' ? error.stderr.trim() : '';
    throw new Error(
      `Unable to read stack outputs from ${stackName} (${region}): ${detail || error.message}`
    );
  }

  const value = stdout.trim();
  if (value === '' || value === 'None' || value === 'null') {
    throw new Error(`Stack output ${key} was not found in ${stackName} (${region})`);
  }
  return value;
}

export async function readStackOutputs(options) {
  const values = {};
  for (const key of STACK_OUTPUT_KEYS) {
    values[key] = await readStackOutput(key, options);
  }

  return {
    apiUrl: values.ApiUrl,
    authorizeUrl: values.OAuthAuthorizeUrl,
    tokenUrl: values.OAuthTokenUrl
  };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  let options;
  try {
    options = parseArgs(argv, env);
  } catch (error) {
    console.error(`[ticket-demo] ERROR: ${error.message}`);
    console.error(USAGE);
    return 2;
  }

  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  try {
    const outputs = await readStackOutputs(options);
    const spec = buildOpenApi(outputs);
    const violations = validateQuickOpenApi(spec);

    if (violations.length > 0) {
      console.error(
        `[ticket-demo] OpenAPI validation failed with ${violations.length} violation(s); no file written.`
      );
      for (const violation of violations) {
        console.error(`- ${violation}`);
      }
      return 1;
    }

    await mkdir(dirname(OUTPUT_FILE), { recursive: true });
    await writeFile(OUTPUT_FILE, `${JSON.stringify(spec, null, 2)}\n`, 'utf8');
    console.log(`[ticket-demo] Wrote ${OUTPUT_FILE}`);
    return 0;
  } catch (error) {
    console.error(`[ticket-demo] ERROR: ${error.message}`);
    return 1;
  }
}

const isCli = (() => {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isCli) {
  main().then(
    (exitCode) => {
      process.exitCode = exitCode;
    },
    (error) => {
      console.error(`[ticket-demo] ERROR: ${error.message}`);
      process.exitCode = 1;
    }
  );
}