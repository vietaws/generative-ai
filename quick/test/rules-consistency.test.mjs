import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  CATEGORIES,
  LIMITS,
  PRIORITIES,
  SLA_HOURS,
  STATUSES
} from '../../backend/src/domain.mjs';

const RULE_FILE_NAMES = [
  '01-category-guide.md',
  '02-priority-sla-rules.md',
  '03-resolution-playbook.md',
  '04-escalation-rules.md'
];

const RULE_FILES = RULE_FILE_NAMES.map((name) => ({
  name,
  text: readFileSync(new URL(`../space/${name}`, import.meta.url), 'utf8')
}));

const ALL_RULES = RULE_FILES.map(({ text }) => text).join('\n');
const ENUM_VALUES = Object.freeze({
  category: CATEGORIES,
  priority: PRIORITIES,
  status: STATUSES
});
const EXPECTED_SLA_HOURS = Object.freeze({ high: 4, medium: 24, low: 72 });
const EXPECTED_LIMITS = Object.freeze({ resolverNote: 2000, aiSuggestion: 4000 });

// These words commonly start explanatory prose after a label. They are not
// enum values, and ignoring them keeps the scan away from ordinary sentences.
const PROSE_STARTERS = new Set([
  'a', 'about', 'after', 'against', 'all', 'also', 'an', 'and', 'another',
  'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before', 'being',
  'below', 'between', 'both', 'but', 'by', 'can', 'could', 'did', 'do',
  'does', 'down', 'during', 'each', 'either', 'for', 'from', 'further',
  'had', 'has', 'have', 'he', 'her', 'here', 'hers', 'him', 'his', 'how',
  'i', 'if', 'in', 'into', 'is', 'it', 'its', 'just', 'me', 'more',
  'most', 'much', 'must', 'my', 'neither', 'no', 'nor', 'not', 'now',
  'of', 'off', 'on', 'once', 'one', 'only', 'or', 'other', 'our',
  'ours', 'out', 'over', 'own', 'per', 'same', 'she', 'should', 'so',
  'some', 'such', 'than', 'that', 'the', 'their', 'theirs', 'them',
  'then', 'there', 'these', 'they', 'this', 'those', 'through', 'to',
  'too', 'under', 'until', 'up', 'us', 'use', 'very', 'via', 'was',
  'we', 'were', 'what', 'when', 'where', 'whether', 'which', 'while',
  'who', 'whom', 'whose', 'why', 'will', 'with', 'without', 'would',
  'you', 'your', 'yours'
]);

// Generic angle-bracket template slots are placeholders, not literal enum
// values. Keep this list narrow so concrete unknown values are still checked.
const ANGLE_BRACKET_PLACEHOLDERS = new Set([
  'category', 'confidence', 'example', 'file', 'new', 'old',
  'placeholder', 'priority', 'status', 'value'
]);

const ASSIGNMENT_RE = /(?:^|[^a-z0-9_])(?:[*_`"' ]*)(category|priority|status)(?:\s+recommendation)?(?:[*_`"' ]*)(?::|=(?!=))\s*/gim;
const VALUES_ARE_RE = /(?:^|[^a-z0-9_])(?:the\s+)?(?:only\s+)?(?:valid\s+)?(category|priority|status)\s+values?\s+are\s+(.+)$/i;
const USE_ONLY_FIELD_VALUES_RE = /(?:^|[^a-z0-9_])use\s+only\s+(?:the\s+)?(?:valid\s+)?(category|priority|status)\s+values?\s+(.+)$/i;
const USE_ONLY_FOR_RE = /(?:^|[^a-z0-9_])(?:use\s+)?only\s+(.+?)\s+for\s+(category|priority|status)\b/i;
const FIELD_IS_RE = /(?:^|[^a-z0-9_])(category|priority|status)\s+is\s+(?=[`<"])(.+)$/i;
const SLA_PROSE_RE = /\b(high|medium|low)\b([^.\n]{0,80}?)\b(\d+)(?:\s+|-)(?:elapsed\s+)?hours?\b/gi;
const RESPECTIVE_HOURS_RE = /(\d+(?:\s*(?::|,|;|\bor\b|\band\b)\s*\d+)*)\s+(?:elapsed\s+)?hours?\s+respectively/i;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsEnumValue(text, value) {
  return new RegExp(`(^|[^a-z0-9_-])${escapeRegExp(value)}(?=$|[^a-z0-9_-])`).test(text);
}

function cleanValue(value) {
  return value
    .replace(/[`*_]/g, '')
    .replace(/^["'“”‘'\s]+|["'“”‘’\s.,;:!?]+$/g, '')
    .trim();
}

function firstValueToken(value) {
  const cleaned = cleanValue(value).replace(/^(?:and|or)\s+/i, '');
  if (!cleaned) return null;

  const match = /^([a-z][a-z0-9_-]*)\b/i.exec(cleaned);
  if (!match || PROSE_STARTERS.has(match[1].toLowerCase())) return null;
  return match[1];
}

function splitValueList(value) {
  return value
    .split(/\s*(?:,|;|\||\bor\b|\band\b)\s*/i)
    .map((part) => firstValueToken(part))
    .filter(Boolean);
}

function parseValueExpression(rightHandSide, { allowNoChange = false } = {}) {
  const text = rightHandSide.trimStart();

  if (text.startsWith('<')) {
    const end = text.indexOf('>');
    if (end !== -1) {
      const values = [];
      for (const alternative of text.slice(1, end).split('|')) {
        const beforeComma = alternative.split(',')[0];
        const value = firstValueToken(beforeComma);
        if (value && !ANGLE_BRACKET_PLACEHOLDERS.has(value.toLowerCase())) {
          values.push(value);
        } else if (!value && allowNoChange && /^no change$/i.test(cleanValue(alternative))) {
          // "no change" is a recommendation, not a priority enum value.
        }
      }
      return values;
    }
  }

  let expression = text.split(/\r?\n/, 1)[0];
  const sentenceEnd = expression.search(/[.!?](?:\s|$)/);
  if (sentenceEnd !== -1) expression = expression.slice(0, sentenceEnd);

  const dash = expression.search(/\s+[—–]\s+/);
  if (dash !== -1) expression = expression.slice(0, dash);

  expression = expression.replace(/\([^)]*\)/g, ' ').replace(/"/g, '');
  return splitValueList(expression);
}

function looksLikeEnumList(rightHandSide) {
  const trimmed = rightHandSide.trimStart();
  if (/^[`<"]/.test(trimmed)) return true;

  const firstSentence = trimmed.split(/[.!?](?:\s|$)/, 1)[0];
  const parts = firstSentence
    .split(/\s*(?:,|;|\||\bor\b|\band\b)\s*/i)
    .map((part) => cleanValue(part))
    .filter(Boolean);

  if (parts.length === 0 || parts.some((part) => !/^[a-z][a-z0-9_-]*$/i.test(part))) {
    return false;
  }

  const knownValues = new Set(Object.values(ENUM_VALUES).flat());
  return parts.length > 1 || parts.some((part) => knownValues.has(part));
}

function addViolation(violations, seen, file, line, field, value, context) {
  const key = `${file}:${line}:${field}:${value}`;
  if (seen.has(key)) return;
  seen.add(key);
  violations.push(`${file}:${line}: ${context} uses unknown ${field} value "${value}"`);
}

function checkValues(violations, seen, file, line, field, values, context) {
  for (const value of values) {
    if (!ENUM_VALUES[field].includes(value)) {
      addViolation(violations, seen, file, line, field, value, context);
    }
  }
}

function assignmentValues(line) {
  const matches = [...line.matchAll(ASSIGNMENT_RE)];
  return matches.map((match, index) => {
    const end = index + 1 < matches.length ? matches[index + 1].index : line.length;
    const field = match[1].toLowerCase();
    return {
      field,
      values: parseValueExpression(line.slice(match.index + match[0].length, end), {
        allowNoChange: field === 'priority' && /recommendation/i.test(match[0])
      })
    };
  });
}

function declarationValues(line) {
  const declarations = [];

  for (const segment of line.split(';')) {
    let match = VALUES_ARE_RE.exec(segment);
    if (match && looksLikeEnumList(match[2])) {
      declarations.push({ field: match[1].toLowerCase(), values: parseValueExpression(match[2]) });
    }

    match = USE_ONLY_FIELD_VALUES_RE.exec(segment);
    if (match && looksLikeEnumList(match[2])) {
      declarations.push({ field: match[1].toLowerCase(), values: parseValueExpression(match[2]) });
    }

    match = USE_ONLY_FOR_RE.exec(segment);
    if (match && looksLikeEnumList(match[1])) {
      declarations.push({ field: match[2].toLowerCase(), values: parseValueExpression(match[1]) });
    }

    match = FIELD_IS_RE.exec(segment);
    if (match && looksLikeEnumList(match[2])) {
      declarations.push({ field: match[1].toLowerCase(), values: parseValueExpression(match[2]) });
    }
  }

  return declarations;
}

function isTableRow(line) {
  return /^\s*\|.*\|\s*$/.test(line);
}

function splitTableRow(line) {
  let row = line.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|')) row = row.slice(0, -1);
  return row.split('|').map((cell) => cell.trim());
}

function isSeparatorRow(line) {
  return splitTableRow(line).every((cell) => /^:?-{3,}:?$/.test(cell));
}

function tableField(header) {
  const normalized = header.replace(/[`*_]/g, '').trim().toLowerCase();
  const match = /^(?:recommended\s+)?(category|priority|status)(?:\s+recommendation)?$/.exec(normalized);
  return match?.[1] ?? null;
}

function readTables(text) {
  const lines = text.split(/\r?\n/);
  const tables = [];

  for (let index = 0; index < lines.length - 1; index += 1) {
    if (!isTableRow(lines[index]) || !isSeparatorRow(lines[index + 1])) continue;

    const rows = [];
    let end = index + 2;
    while (end < lines.length && isTableRow(lines[end])) {
      rows.push({ cells: splitTableRow(lines[end]), line: end + 1 });
      end += 1;
    }

    tables.push({
      header: splitTableRow(lines[index]),
      rows,
      line: index + 1
    });
    index = end - 1;
  }

  return tables;
}

function sectionEnumLists(text) {
  const lists = [];
  let sectionField = null;
  let sectionTitle = '';

  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      sectionTitle = heading[1];
      if (/\bstatus\b/i.test(sectionTitle)) sectionField = 'status';
      else if (/\bpriority\b/i.test(sectionTitle)) sectionField = 'priority';
      else if (/\bcategory\b/i.test(sectionTitle)) sectionField = 'category';
      else sectionField = null;
      continue;
    }

    // A bare "Use only ...:" list is unambiguous only in an enum-named
    // section. Require code formatting so ordinary prose is not inspected.
    const list = /^\s*Use\s+only\s+(.+):\s*$/i.exec(line);
    if (sectionField && list && list[1].includes('`')) {
      lists.push({
        field: sectionField,
        values: parseValueExpression(list[1]),
        line: index + 1,
        context: `section "${sectionTitle}"`
      });
    }
  }

  return lists;
}

function collectUnknownEnumViolations(ruleFiles = RULE_FILES) {
  const violations = [];
  const seen = new Set();

  for (const { name, text } of ruleFiles) {
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      const lineNumber = index + 1;

      for (const assignment of assignmentValues(line)) {
        checkValues(violations, seen, name, lineNumber, assignment.field, assignment.values, 'explicit assignment');
      }

      for (const declaration of declarationValues(line)) {
        checkValues(violations, seen, name, lineNumber, declaration.field, declaration.values, 'enum declaration');
      }
    }

    for (const list of sectionEnumLists(text)) {
      checkValues(violations, seen, name, list.line, list.field, list.values, list.context);
    }

    for (const table of readTables(text)) {
      const enumColumns = table.header
        .map((header, column) => ({ field: tableField(header), header, column }))
        .filter(({ field }) => field !== null);

      for (const row of table.rows) {
        for (const { field, header, column } of enumColumns) {
          const values = parseValueExpression(row.cells[column] ?? '', {
            allowNoChange: field === 'priority' && /recommend/i.test(header)
          });
          checkValues(violations, seen, name, row.line, field, values, `table column "${header}"`);
        }
      }
    }
  }

  return violations;
}

function collectSlaMappings() {
  const mappings = [];

  for (const { name, text } of RULE_FILES) {
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      const lineNumber = index + 1;

      if (/\brespectively\b/i.test(line)) {
        const slaIndex = line.search(/\bSLA\b/i);
        const hoursMatch = RESPECTIVE_HOURS_RE.exec(line);
        if (slaIndex !== -1 && hoursMatch) {
          const priorities = [...line.slice(0, slaIndex).matchAll(/\b(high|medium|low)\b/gi)]
            .map((match) => match[1].toLowerCase());
          const hours = [...hoursMatch[1].matchAll(/\d+/g)].map((match) => Number(match[0]));
          if (priorities.length === hours.length) {
            priorities.forEach((priority, position) => {
              mappings.push({ file: name, line: lineNumber, priority, hours: hours[position] });
            });
          }
        }
        continue;
      }

      for (const match of line.matchAll(SLA_PROSE_RE)) {
        mappings.push({
          file: name,
          line: lineNumber,
          priority: match[1].toLowerCase(),
          hours: Number(match[3])
        });
      }
    }

    for (const table of readTables(text)) {
      const priorityColumn = table.header.findIndex((header) => tableField(header) === 'priority');
      const slaColumn = table.header.findIndex((header) => /^sla(?:\s+hours?)?$/i.test(header.replace(/[`*_]/g, '').trim()));
      if (priorityColumn === -1 || slaColumn === -1) continue;

      for (const row of table.rows) {
        const priorities = parseValueExpression(row.cells[priorityColumn] ?? '');
        const hoursMatch = /^\s*`?(\d+)(?:\s*hours?)?`?\s*$/i.exec(row.cells[slaColumn] ?? '');
        if (!hoursMatch) continue;

        for (const priority of priorities) {
          mappings.push({
            file: name,
            line: row.line,
            priority,
            hours: Number(hoursMatch[1])
          });
        }
      }
    }
  }

  return mappings;
}

function collectDocumentedLimits() {
  const documented = [];

  for (const { name, text } of RULE_FILES) {
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (/\brespectively\b/i.test(line)) continue;

      for (const field of Object.keys(EXPECTED_LIMITS)) {
        const limitPattern = new RegExp(
          `\\b${field}\\b([^.\\n]{0,100}?)\\b(\\d[\\d,]*)(?:\\s+|-)(?:characters?|chars?)\\b`,
          'gi'
        );

        for (const match of line.matchAll(limitPattern)) {
          documented.push({
            file: name,
            line: index + 1,
            field,
            limit: Number(match[2].replace(/,/g, ''))
          });
        }
      }
    }
  }

  return documented;
}

test('rule files mention every category, priority, and status value', () => {
  for (const [field, values] of Object.entries(ENUM_VALUES)) {
    for (const value of values) {
      assert.ok(
        containsEnumValue(ALL_RULES, value),
        `No rule file mentions ${field} value "${value}"`
      );
    }
  }
});

test('priority values and documented SLA hours match the backend domain', () => {
  assert.deepEqual(
    Object.keys(SLA_HOURS).sort(),
    Object.keys(EXPECTED_SLA_HOURS).sort(),
    'SLA_HOURS keys must match the priority enum'
  );
  assert.deepEqual(
    [...PRIORITIES].sort(),
    Object.keys(EXPECTED_SLA_HOURS).sort(),
    'PRIORITIES must match the documented SLA priorities'
  );

  for (const [priority, hours] of Object.entries(EXPECTED_SLA_HOURS)) {
    assert.equal(SLA_HOURS[priority], hours, `SLA_HOURS.${priority} must be ${hours}`);
  }

  const mappings = collectSlaMappings();
  for (const mapping of mappings) {
    assert.ok(
      Object.hasOwn(EXPECTED_SLA_HOURS, mapping.priority),
      `${mapping.file}:${mapping.line}: no SLA is defined for priority "${mapping.priority}"`
    );
    assert.equal(
      mapping.hours,
      EXPECTED_SLA_HOURS[mapping.priority],
      `${mapping.file}:${mapping.line}: ${mapping.priority} SLA must be ${EXPECTED_SLA_HOURS[mapping.priority]} hours`
    );
  }

  for (const priority of Object.keys(EXPECTED_SLA_HOURS)) {
    assert.ok(
      mappings.some((mapping) => mapping.priority === priority),
      `No rule file documents the SLA for ${priority}`
    );
  }
});

test('documented resolverNote and aiSuggestion limits match the backend domain', () => {
  for (const [field, limit] of Object.entries(EXPECTED_LIMITS)) {
    assert.equal(LIMITS[field], limit, `LIMITS.${field} must be ${limit}`);
  }

  const documented = collectDocumentedLimits();
  for (const entry of documented) {
    assert.equal(
      entry.limit,
      EXPECTED_LIMITS[entry.field],
      `${entry.file}:${entry.line}: ${entry.field} limit must be ${EXPECTED_LIMITS[entry.field]} characters`
    );
  }

  for (const field of Object.keys(EXPECTED_LIMITS)) {
    assert.ok(
      documented.some((entry) => entry.field === field),
      `No rule file documents the ${field} character limit`
    );
  }
});

test('explicit category, priority, and status assignments use only known values', () => {
  assert.deepEqual(collectUnknownEnumViolations(), []);
});

// Validates: Requirements 11.2
test('canonical aiSuggestion angle-bracket placeholders are not enum assignments', () => {
  const canonicalTemplate = [
    'Category: <value> (was <old>) | Confidence: high|medium|low',
    'Reasoning: <1-3 sentences>',
    'Rule: <file#section or built-in guide>'
  ].join('\n');

  assert.deepEqual(
    collectUnknownEnumViolations([
      { name: 'ai-suggestion-template.md', text: canonicalTemplate }
    ]),
    []
  );
});

// Validates: Requirements 11.2
test('concrete unknown enum assignments are still reported', () => {
  assert.deepEqual(
    collectUnknownEnumViolations([
      { name: 'invalid-rule.md', text: 'Category: invented' }
    ]),
    ['invalid-rule.md:1: explicit assignment uses unknown category value "invented"']
  );

  // Keep validating enum alternatives in angle brackets; only placeholders
  // are ignored, so a real unknown alternative must still be reported.
  assert.deepEqual(
    collectUnknownEnumViolations([
      { name: 'invalid-alternative.md', text: 'Category: <technical|invented>' }
    ]),
    ['invalid-alternative.md:1: explicit assignment uses unknown category value "invented"']
  );
});