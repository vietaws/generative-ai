import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  QUICK_LIB_FILES,
  StagingError,
  stageLambda
} from '../stage-lambda.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SCRIPT_PATH = fileURLToPath(new URL('../stage-lambda.mjs', import.meta.url));
const TEMPLATE_PATH = join(REPO_ROOT, 'infra', 'template.yaml');
const REQUIRED_BUNDLE_FILES = Object.freeze([
  'backend/src/index.mjs',
  'backend/src/quick-setup.mjs',
  'quick/lib/openapi.mjs',
  'quick/lib/openapi-rules.mjs'
]);
const EXCLUDED_SENTINEL = 'STAGE_LAMBDA_EXCLUDED_SENTINEL_NOT_A_REAL_SECRET';
const VALID_QUICK_ENV = Object.freeze({
  QUICK_CLIENT_ID: 'quick-client-id',
  QUICK_API_URL: 'https://api.example.com',
  COGNITO_DOMAIN_URL: 'https://ticket-demo.auth.ap-southeast-1.amazoncognito.com',
  OAUTH_AUTHORIZE_URL: 'https://ticket-demo.auth.ap-southeast-1.amazoncognito.com/oauth2/authorize',
  OAUTH_TOKEN_URL: 'https://ticket-demo.auth.ap-southeast-1.amazoncognito.com/oauth2/token',
  QUICK_REDIRECT_URLS: 'https://localhost/quick-placeholder'
});

function makeTempDir(t, prefix) {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function listFiles(root, prefix = '') {
  const files = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...listFiles(join(root, entry.name), relativePath));
    } else if (entry.isFile()) {
      files.push(relativePath);
    }
  }
  return files.sort();
}

function makeSourceFixture(t) {
  const root = makeTempDir(t, 'stage-lambda-fixture-');
  mkdirSync(join(root, 'backend', 'src'), { recursive: true });
  mkdirSync(join(root, 'quick', 'lib'), { recursive: true });

  for (const name of readdirSync(join(REPO_ROOT, 'backend', 'src'))) {
    copyFileSync(
      join(REPO_ROOT, 'backend', 'src', name),
      join(root, 'backend', 'src', name)
    );
  }
  for (const name of QUICK_LIB_FILES) {
    copyFileSync(
      join(REPO_ROOT, 'quick', 'lib', name),
      join(root, 'quick', 'lib', name)
    );
  }

  return root;
}

function stageRealRepository(t) {
  const outputDir = join(makeTempDir(t, 'stage-lambda-output-'), 'lambda-package');
  return stageLambda({ rootDir: REPO_ROOT, outputDir });
}

function assertStagingError(fn, pattern) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof StagingError, `Expected StagingError, received ${error}`);
    assert.match(error.message, pattern);
    return true;
  });
}

// Validates: Requirements 3.6, 9.7
test('staged bundle contains the Lambda entry point, quick setup, and canonical generator files', (t) => {
  const result = stageRealRepository(t);

  for (const relativePath of REQUIRED_BUNDLE_FILES) {
    assert.ok(
      existsSync(join(result.lambdaDir, relativePath)),
      `staged bundle is missing ${relativePath}`
    );
  }

  for (const name of readdirSync(join(REPO_ROOT, 'backend', 'src'))) {
    assert.ok(
      existsSync(join(result.lambdaDir, 'backend', 'src', name)),
      `backend/src/${name} was not staged`
    );
  }

  assert.deepEqual(
    readdirSync(join(result.lambdaDir, 'quick', 'lib')).sort(),
    [...QUICK_LIB_FILES].sort(),
    'only the two canonical quick/lib generator files may be staged'
  );
  assert.deepEqual(
    result.files,
    listFiles(result.lambdaDir),
    'the reported file list must match the files actually staged'
  );
});

// Validates: Requirements 3.6, 9.7
test('staged template uses Code: ./lambda and Handler: backend/src/index.handler only', (t) => {
  const originalTemplate = readFileSync(TEMPLATE_PATH, 'utf8');
  const result = stageRealRepository(t);
  const stagedTemplate = readFileSync(result.templateFile, 'utf8');

  const resourceStart = stagedTemplate.indexOf('  TicketsFunction:\n');
  const resourceEnd = stagedTemplate.indexOf('\n  HttpApi:', resourceStart);
  assert.notEqual(resourceStart, -1, 'staged template must keep TicketsFunction');
  assert.notEqual(resourceEnd, -1, 'staged template must keep HttpApi after TicketsFunction');

  const ticketsFunction = stagedTemplate.slice(resourceStart, resourceEnd);
  assert.match(ticketsFunction, /^      Handler: backend\/src\/index\.handler$/m);
  assert.match(ticketsFunction, /^      Code: \.\/lambda$/m);
  assert.doesNotMatch(ticketsFunction, /^      Handler: index\.handler$/m);
  assert.doesNotMatch(ticketsFunction, /^      Code: \.\.\/backend\/src$/m);

  const originalLines = originalTemplate.split('\n');
  const stagedLines = stagedTemplate.split('\n');
  assert.equal(stagedLines.length, originalLines.length, 'staging must not add or remove template lines');

  const changes = [];
  for (let index = 0; index < originalLines.length; index += 1) {
    if (originalLines[index] !== stagedLines[index]) {
      changes.push({ from: originalLines[index], to: stagedLines[index] });
    }
  }
  assert.deepEqual(changes, [
    {
      from: '      Handler: index.handler',
      to: '      Handler: backend/src/index.handler'
    },
    {
      from: '      Code: ../backend/src',
      to: '      Code: ./lambda'
    }
  ]);
  assert.equal(
    readFileSync(TEMPLATE_PATH, 'utf8'),
    originalTemplate,
    'staging must leave the repository template unchanged'
  );
});

// Validates: Requirements 3.6, 9.7
test('staged backend modules resolve the preserved ../../quick/lib import layout', async (t) => {
  const result = stageRealRepository(t);
  const quickSetupPath = join(result.lambdaDir, 'backend', 'src', 'quick-setup.mjs');
  const quickSetupSource = readFileSync(quickSetupPath, 'utf8');

  assert.match(quickSetupSource, /from '\.\.\/\.\.\/quick\/lib\/openapi\.mjs'/);
  assert.match(quickSetupSource, /from '\.\.\/\.\.\/quick\/lib\/openapi-rules\.mjs'/);
  assert.ok(existsSync(join(result.lambdaDir, 'quick', 'lib', 'openapi.mjs')));
  assert.ok(existsSync(join(result.lambdaDir, 'quick', 'lib', 'openapi-rules.mjs')));

  // Import the staged module itself so Node resolves the relative imports from
  // the staged lambda/backend/src -> lambda/quick/lib layout.
  const { createQuickSetup } = await import(pathToFileURL(quickSetupPath).href);
  const quickSetup = createQuickSetup({
    env: VALID_QUICK_ENV,
    describeUserPoolClient: async () => {
      throw new Error('OpenAPI generation must not call Cognito');
    }
  });

  assert.deepEqual(quickSetup.getPublicConfig(), {
    baseUrl: VALID_QUICK_ENV.QUICK_API_URL,
    clientId: VALID_QUICK_ENV.QUICK_CLIENT_ID,
    domainUrl: VALID_QUICK_ENV.COGNITO_DOMAIN_URL,
    authorizationUrl: VALID_QUICK_ENV.OAUTH_AUTHORIZE_URL,
    tokenUrl: VALID_QUICK_ENV.OAUTH_TOKEN_URL,
    redirectUrls: ['https://localhost/quick-placeholder']
  });

  const document = quickSetup.getOpenApiDocument();
  const operationIds = [];
  for (const pathItem of Object.values(document.paths)) {
    for (const operation of Object.values(pathItem)) {
      operationIds.push(operation.operationId);
    }
  }
  assert.deepEqual(operationIds.sort(), ['getTicket', 'listTickets', 'updateTicket']);
});

// Validates: Requirements 3.6, 9.7
test('staging excludes tests, .env, credentials, generated files, and secret fixtures', (t) => {
  const root = makeSourceFixture(t);

  const excludedBackendFiles = [
    '.env',
    '.env.local',
    '.env.production',
    'credentials',
    'credentials.json',
    'id_rsa',
    'client.pem',
    'domain.test.mjs',
    'router.spec.mjs',
    'generated-fixture.json',
    'generated.secret.json',
    'secret-fixture.json',
    'quick-client-secret.json',
    'client_secret.txt',
    'secret-notes.md'
  ];
  for (const name of excludedBackendFiles) {
    writeFileSync(join(root, 'backend', 'src', name), `${EXCLUDED_SENTINEL}\n`);
  }

  for (const directory of ['test', 'tests', '__tests__', 'generated', 'node_modules']) {
    mkdirSync(join(root, 'backend', 'src', directory), { recursive: true });
    writeFileSync(
      join(root, 'backend', 'src', directory, 'leak.mjs'),
      `${EXCLUDED_SENTINEL}\n`
    );
  }

  mkdirSync(join(root, 'backend', 'src', 'nested', 'generated'), { recursive: true });
  writeFileSync(
    join(root, 'backend', 'src', 'nested', 'nested.test.mjs'),
    `${EXCLUDED_SENTINEL}\n`
  );
  writeFileSync(
    join(root, 'backend', 'src', 'nested', 'generated', 'leak.mjs'),
    `${EXCLUDED_SENTINEL}\n`
  );

  mkdirSync(join(root, 'quick', 'generated'), { recursive: true });
  writeFileSync(
    join(root, 'quick', 'generated', 'ticket-api.openapi.json'),
    `${EXCLUDED_SENTINEL}\n`
  );
  mkdirSync(join(root, 'quick', 'lib', 'generated'), { recursive: true });
  writeFileSync(
    join(root, 'quick', 'lib', 'generated', 'ticket-api.openapi.json'),
    `${EXCLUDED_SENTINEL}\n`
  );
  writeFileSync(
    join(root, 'quick', 'lib', 'openapi.test.mjs'),
    `${EXCLUDED_SENTINEL}\n`
  );

  const outputDir = join(makeTempDir(t, 'stage-lambda-exclude-output-'), 'lambda-package');
  const result = stageLambda({ rootDir: root, outputDir, templateFile: TEMPLATE_PATH });
  const stagedFiles = listFiles(result.lambdaDir);

  const expectedBackendFiles = readdirSync(join(REPO_ROOT, 'backend', 'src'))
    .map((name) => `backend/src/${name}`);
  const expectedQuickFiles = QUICK_LIB_FILES.map((name) => `quick/lib/${name}`);
  assert.deepEqual(stagedFiles, [...expectedBackendFiles, ...expectedQuickFiles].sort());

  for (const relativePath of stagedFiles) {
    const baseName = relativePath.split('/').pop();
    assert.doesNotMatch(relativePath, /(^|\/)(?:test|tests|__tests__|generated|node_modules)(?:\/|$)/);
    assert.doesNotMatch(baseName, /^\.env(?:\.|$)/i);
    assert.doesNotMatch(baseName, /\.(?:test|spec)\.[^.]+$/i);
    assert.doesNotMatch(baseName, /(?:^|[._-])generated(?:[._-]|$)/i);
    assert.doesNotMatch(baseName, /(?:^|[._-])credentials?(?:[._-]|$)/i);
    assert.doesNotMatch(baseName, /(?:^|[._-])secrets?(?:[._-]|$)/i);
    assert.doesNotMatch(baseName, /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|$)/i);
    assert.doesNotMatch(baseName, /\.(?:cer|crt|key|p12|pem|pfx|ppk)$/i);
  }

  const stagedText = stagedFiles
    .map((relativePath) => readFileSync(join(result.lambdaDir, relativePath), 'utf8'))
    .join('\n');
  assert.equal(
    stagedText.includes(EXCLUDED_SENTINEL),
    false,
    'excluded fixture content must not appear in the staged bundle'
  );
});

// Validates: Requirements 3.6, 9.7
test('missing required sources fail clearly before creating output', async (t) => {
  await t.test('missing backend/src directory', (st) => {
    const root = makeTempDir(st, 'stage-lambda-missing-dir-');
    mkdirSync(join(root, 'quick', 'lib'), { recursive: true });
    for (const name of QUICK_LIB_FILES) {
      writeFileSync(join(root, 'quick', 'lib', name), '// fixture\n');
    }
    const outputDir = join(root, 'lambda-package');

    assertStagingError(
      () => stageLambda({ rootDir: root, outputDir, templateFile: TEMPLATE_PATH }),
      /Required source directory is missing: backend\/src/
    );
    assert.equal(existsSync(outputDir), false);
  });

  await t.test('missing backend/src/index.mjs', (st) => {
    const root = makeSourceFixture(st);
    rmSync(join(root, 'backend', 'src', 'index.mjs'));
    const outputDir = join(makeTempDir(st, 'stage-lambda-missing-index-'), 'lambda-package');

    assertStagingError(
      () => stageLambda({ rootDir: root, outputDir, templateFile: TEMPLATE_PATH }),
      /Required source file is missing: backend\/src\/index\.mjs/
    );
    assert.equal(existsSync(outputDir), false);
  });

  await t.test('missing quick/lib/openapi-rules.mjs', (st) => {
    const root = makeSourceFixture(st);
    rmSync(join(root, 'quick', 'lib', 'openapi-rules.mjs'));
    const outputDir = join(makeTempDir(st, 'stage-lambda-missing-rules-'), 'lambda-package');

    assertStagingError(
      () => stageLambda({ rootDir: root, outputDir, templateFile: TEMPLATE_PATH }),
      /Required source file is missing: quick\/lib\/openapi-rules\.mjs/
    );
    assert.equal(existsSync(outputDir), false);
  });
});

// Validates: Requirements 3.6, 9.7
test('unexpected TicketsFunction template lines fail clearly', async (t) => {
  const template = readFileSync(TEMPLATE_PATH, 'utf8');
  const cases = [
    {
      name: 'missing TicketsFunction resource',
      content: template.replace('  TicketsFunction:\n', '  RenamedTicketsFunction:\n'),
      expected: /CloudFormation template is missing the expected "TicketsFunction" resource/
    },
    {
      name: 'unexpected Handler value',
      content: template.replace(
        '      Handler: index.handler',
        '      Handler: other.handler'
      ),
      expected: /Expected TicketsFunction Handler "index\.handler" but found "other\.handler"/
    },
    {
      name: 'unexpected Code value',
      content: template.replace(
        '      Code: ../backend/src',
        '      Code: ./backend'
      ),
      expected: /Expected TicketsFunction Code "\.\.\/backend\/src" but found "\.\/backend"/
    },
    {
      name: 'missing Handler line',
      content: template.replace('      Handler: index.handler\n', ''),
      expected: /missing the expected "Handler: index\.handler" line for TicketsFunction/
    },
    {
      name: 'missing Code line',
      content: template.replace('      Code: ../backend/src\n', ''),
      expected: /missing the expected "Code: \.\.\/backend\/src" line for TicketsFunction/
    },
    {
      name: 'duplicate Handler line',
      content: template.replace(
        '      Handler: index.handler\n',
        '      Handler: index.handler\n      Handler: index.handler\n'
      ),
      expected: /CloudFormation template contains multiple Handler lines for TicketsFunction/
    }
  ];

  for (const testCase of cases) {
    await t.test(testCase.name, (st) => {
      const root = makeSourceFixture(st);
      const templateFile = join(root, 'template.yaml');
      writeFileSync(templateFile, testCase.content);
      const outputDir = join(makeTempDir(st, 'stage-lambda-bad-template-'), 'lambda-package');

      assertStagingError(
        () => stageLambda({ rootDir: root, outputDir, templateFile }),
        testCase.expected
      );
      assert.equal(existsSync(outputDir), false);
    });
  }
});

// Validates: Requirements 3.6, 9.7
test('stage-lambda CLI reports success and failures clearly', (t) => {
  const outputDir = join(makeTempDir(t, 'stage-lambda-cli-'), 'lambda-package');
  const success = spawnSync(
    process.execPath,
    [
      SCRIPT_PATH,
      '--root', REPO_ROOT,
      '--template', TEMPLATE_PATH,
      '--output-dir', outputDir
    ],
    { encoding: 'utf8' }
  );

  assert.equal(success.status, 0, success.stderr);
  assert.match(success.stdout, /Staged \d+ Lambda source files in /);
  assert.ok(existsSync(join(outputDir, 'template.yaml')));
  for (const relativePath of REQUIRED_BUNDLE_FILES) {
    assert.ok(existsSync(join(outputDir, 'lambda', relativePath)));
  }

  const missingRoot = makeTempDir(t, 'stage-lambda-cli-missing-');
  const failure = spawnSync(
    process.execPath,
    [
      SCRIPT_PATH,
      '--root', missingRoot,
      '--template', TEMPLATE_PATH,
      '--output-dir', join(missingRoot, 'lambda-package')
    ],
    { encoding: 'utf8' }
  );

  assert.notEqual(failure.status, 0);
  assert.match(
    failure.stderr,
    /stage-lambda: ERROR: Required source directory is missing: backend\/src/
  );
  assert.doesNotMatch(failure.stderr, /\n\s+at /);

  const usage = spawnSync(process.execPath, [SCRIPT_PATH], { encoding: 'utf8' });
  assert.notEqual(usage.status, 0);
  assert.match(usage.stderr, /--output-dir is required/);
  assert.match(usage.stderr, /Usage: node scripts\/stage-lambda\.mjs/);
});

// Validates: Requirements 3.6, 9.7
test('temporary staging directories are cleaned up after success', async (t) => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'stage-lambda-cleanup-'));

  await t.test('stage into a temporary directory', (st) => {
    st.after(() => rmSync(tempRoot, { recursive: true, force: true }));
    const outputDir = join(tempRoot, 'lambda-package');
    const result = stageLambda({ rootDir: REPO_ROOT, outputDir });

    assert.equal(result.outputDir, outputDir);
    assert.equal(existsSync(outputDir), true);
  });

  assert.equal(existsSync(tempRoot), false, 'the staging temporary directory must be removed');
});