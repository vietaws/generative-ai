#!/usr/bin/env node
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DEFAULT_ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const LAMBDA_DIRECTORY = 'lambda';
const STAGED_TEMPLATE_NAME = 'template.yaml';
const EXPECTED_HANDLER = 'index.handler';
const EXPECTED_CODE = '../backend/src';
const STAGED_HANDLER = 'backend/src/index.handler';
const STAGED_CODE = './lambda';

// quick/lib/openapi.mjs and openapi-rules.mjs have no imports of their own, so
// these two files are the complete canonical generator surface needed by Lambda.
export const QUICK_LIB_FILES = Object.freeze([
  'openapi.mjs',
  'openapi-rules.mjs'
]);

const REQUIRED_SOURCE_FILES = Object.freeze([
  'backend/src/index.mjs',
  ...QUICK_LIB_FILES.map((file) => `quick/lib/${file}`)
]);

const EXCLUDED_DIRECTORY_NAMES = new Set([
  '.git',
  '__tests__',
  'coverage',
  'generated',
  'node_modules',
  'test',
  'tests'
]);

const EXCLUDED_FILE_NAMES = new Set([
  '.DS_Store',
  '.npmrc',
  '.netrc',
  'Thumbs.db',
  'credentials',
  'credentials.json',
  'credentials.txt'
]);

// These patterns keep local test fixtures, generated artifacts, environment
// files, private keys, and secret material out of the deployment bundle.
const EXCLUDED_FILE_PATTERNS = Object.freeze([
  /^\.env(?:\.|$)/i,
  /\.(?:test|spec)\.[^.]+$/i,
  /(?:^|[._-])generated(?:[._-]|$)/i,
  /(?:^|[._-])credentials?(?:[._-]|$)/i,
  /(?:^|[._-])secrets?(?:[._-]|$)/i,
  /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|$)/i,
  /\.(?:cer|crt|key|p12|pem|pfx|ppk)$/i
]);

const USAGE = `Usage: node scripts/stage-lambda.mjs --output-dir <directory> [options]

Stages the Lambda deployment bundle and writes a temporary CloudFormation
template. The staging directory is safe to place under a temporary directory
that the caller removes after packaging.

Options:
  --output-dir <directory>  Empty or new directory for lambda/ and template.yaml (required)
  --root <directory>        Repository root (default: the parent of scripts/)
  --template <file>         CloudFormation template (default: <root>/infra/template.yaml)
  --help, -h                Show this help`;

export class StagingError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StagingError';
  }
}

function fail(message) {
  throw new StagingError(message);
}

export function parseArgs(argv) {
  const options = {
    outputDir: null,
    rootDir: DEFAULT_ROOT_DIR,
    templateFile: null,
    help: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else if (argument === '--output-dir' || argument === '--root' || argument === '--template') {
      if (index + 1 >= argv.length) {
        fail(`${argument} requires a value`);
      }
      const value = argv[++index];
      if (value.startsWith('--')) {
        fail(`${argument} requires a value`);
      }
      if (argument === '--output-dir') options.outputDir = value;
      if (argument === '--root') options.rootDir = value;
      if (argument === '--template') options.templateFile = value;
    } else {
      fail(`Unknown argument: ${argument}`);
    }
  }

  if (!options.help && (typeof options.outputDir !== 'string' || options.outputDir.length === 0)) {
    fail('--output-dir is required');
  }

  return options;
}

function isExcludedFile(fileName) {
  if (EXCLUDED_FILE_NAMES.has(fileName)) return true;
  return EXCLUDED_FILE_PATTERNS.some((pattern) => pattern.test(fileName));
}

function copyDirectoryContents(sourceDir, destinationDir, copiedFiles, relativePrefix = '') {
  mkdirSync(destinationDir, { recursive: true });

  for (const entry of readdirSync(sourceDir, { withFileTypes: true })) {
    const sourcePath = join(sourceDir, entry.name);
    const destinationPath = join(destinationDir, entry.name);
    const relativePath = relativePrefix ? `${relativePrefix}/${entry.name}` : entry.name;

    if (entry.isSymbolicLink()) {
      // A symlink could point outside the source tree (for example at a
      // credential file), so never follow it into the deployment bundle.
      continue;
    }
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRECTORY_NAMES.has(entry.name)) continue;
      copyDirectoryContents(sourcePath, destinationPath, copiedFiles, relativePath);
      continue;
    }
    if (!entry.isFile() || isExcludedFile(entry.name)) continue;

    copyFileSync(sourcePath, destinationPath);
    copiedFiles.push(relativePath);
  }
}

function requireSourceFile(rootDir, relativePath) {
  const sourcePath = join(rootDir, relativePath);
  let stats;
  try {
    stats = lstatSync(sourcePath);
  } catch {
    fail(`Required source file is missing: ${relativePath} (under ${rootDir})`);
  }
  if (!stats.isFile() || stats.isSymbolicLink()) {
    fail(`Required source is not a regular file: ${relativePath} (under ${rootDir})`);
  }
  return sourcePath;
}

function requireSourceDirectory(rootDir, relativePath) {
  const sourcePath = join(rootDir, relativePath);
  let stats;
  try {
    stats = lstatSync(sourcePath);
  } catch {
    fail(`Required source directory is missing: ${relativePath} (under ${rootDir})`);
  }
  if (!stats.isDirectory() || stats.isSymbolicLink()) {
    fail(`Required source is not a directory: ${relativePath} (under ${rootDir})`);
  }
  return sourcePath;
}

function replaceTicketsFunctionPackaging(template) {
  const newline = template.includes('\r\n') ? '\r\n' : '\n';
  const lines = template.split(newline);
  const resourceStart = lines.findIndex((line) => /^ {2}TicketsFunction:\s*$/.test(line));

  if (resourceStart === -1) {
    fail('CloudFormation template is missing the expected "TicketsFunction" resource');
  }

  let resourceEnd = lines.length;
  for (let index = resourceStart + 1; index < lines.length; index += 1) {
    if (/^ {2}\S/.test(lines[index])) {
      resourceEnd = index;
      break;
    }
  }

  let handlerIndex = -1;
  let codeIndex = -1;
  for (let index = resourceStart + 1; index < resourceEnd; index += 1) {
    const handlerMatch = /^(\s*)Handler:\s*(\S.*?)\s*$/.exec(lines[index]);
    if (handlerMatch) {
      if (handlerIndex !== -1) {
        fail('CloudFormation template contains multiple Handler lines for TicketsFunction');
      }
      if (handlerMatch[2] !== EXPECTED_HANDLER) {
        fail(`Expected TicketsFunction Handler "${EXPECTED_HANDLER}" but found "${handlerMatch[2]}"`);
      }
      handlerIndex = index;
      continue;
    }

    const codeMatch = /^(\s*)Code:\s*(\S.*?)\s*$/.exec(lines[index]);
    if (codeMatch) {
      if (codeIndex !== -1) {
        fail('CloudFormation template contains multiple Code lines for TicketsFunction');
      }
      if (codeMatch[2] !== EXPECTED_CODE) {
        fail(`Expected TicketsFunction Code "${EXPECTED_CODE}" but found "${codeMatch[2]}"`);
      }
      codeIndex = index;
    }
  }

  if (handlerIndex === -1) {
    fail(`CloudFormation template is missing the expected "Handler: ${EXPECTED_HANDLER}" line for TicketsFunction`);
  }
  if (codeIndex === -1) {
    fail(`CloudFormation template is missing the expected "Code: ${EXPECTED_CODE}" line for TicketsFunction`);
  }

  const handlerIndent = /^(\s*)/.exec(lines[handlerIndex])[1];
  const codeIndent = /^(\s*)/.exec(lines[codeIndex])[1];
  lines[handlerIndex] = `${handlerIndent}Handler: ${STAGED_HANDLER}`;
  lines[codeIndex] = `${codeIndent}Code: ${STAGED_CODE}`;

  return lines.join(newline);
}

function prepareOutputDirectory(outputDir) {
  if (existsSync(outputDir)) {
    if (!lstatSync(outputDir).isDirectory()) {
      fail(`Output path exists and is not a directory: ${outputDir}`);
    }
    if (readdirSync(outputDir).length > 0) {
      fail(`Output directory must be empty: ${outputDir}`);
    }
  } else {
    mkdirSync(outputDir, { recursive: true });
  }
}

export function stageLambda({ rootDir = DEFAULT_ROOT_DIR, outputDir, templateFile } = {}) {
  if (typeof outputDir !== 'string' || outputDir.length === 0) {
    fail('An output directory is required');
  }

  const absoluteRoot = resolve(rootDir);
  const absoluteOutput = resolve(outputDir);
  const sourceTemplate = templateFile
    ? resolve(templateFile)
    : join(absoluteRoot, 'infra', 'template.yaml');

  if (!existsSync(sourceTemplate) || !lstatSync(sourceTemplate).isFile()) {
    fail(`CloudFormation template not found: ${sourceTemplate}`);
  }

  const backendSource = requireSourceDirectory(absoluteRoot, 'backend/src');
  const requiredSources = new Map(
    REQUIRED_SOURCE_FILES.map((relativePath) => [
      relativePath,
      requireSourceFile(absoluteRoot, relativePath)
    ])
  );

  const template = readFileSync(sourceTemplate, 'utf8');
  const stagedTemplate = replaceTicketsFunctionPackaging(template);

  prepareOutputDirectory(absoluteOutput);
  const lambdaDir = join(absoluteOutput, LAMBDA_DIRECTORY);
  const copiedFiles = [];

  copyDirectoryContents(
    backendSource,
    join(lambdaDir, 'backend', 'src'),
    copiedFiles,
    'backend/src'
  );

  const quickLibDestination = join(lambdaDir, 'quick', 'lib');
  mkdirSync(quickLibDestination, { recursive: true });
  for (const fileName of QUICK_LIB_FILES) {
    const sourcePath = requiredSources.get(`quick/lib/${fileName}`);
    copyFileSync(sourcePath, join(quickLibDestination, fileName));
    copiedFiles.push(`quick/lib/${fileName}`);
  }

  const stagedTemplateFile = join(absoluteOutput, STAGED_TEMPLATE_NAME);
  writeFileSync(stagedTemplateFile, stagedTemplate, 'utf8');

  return {
    outputDir: absoluteOutput,
    lambdaDir,
    templateFile: stagedTemplateFile,
    files: copiedFiles.sort()
  };
}

function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`stage-lambda: ${error.message}`);
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

  if (options.help) {
    console.log(USAGE);
    return;
  }

  try {
    const result = stageLambda({
      rootDir: options.rootDir,
      outputDir: options.outputDir,
      templateFile: options.templateFile
    });
    console.log(
      `Staged ${result.files.length} Lambda source files in ${result.lambdaDir} ` +
      `with template ${result.templateFile}`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`stage-lambda: ERROR: ${message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2));
}