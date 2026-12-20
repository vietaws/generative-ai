// A small, safe Markdown subset for agent answers. The parser returns plain
// data; the renderer builds DOM nodes with createElement/textContent only, so
// model output can never inject HTML.
//
// Supported: # headings, paragraphs, - / 1. lists, | tables |, > quotes,
// --- rules, ``` code blocks, **bold** and `code` inline.

const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const BULLET_RE = /^\s*[-*+]\s+(.*)$/;
const ORDERED_RE = /^\s*\d+[.)]\s+(.*)$/;
const TABLE_RE = /^\s*\|.*\|\s*$/;
const TABLE_DIVIDER_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const HR_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;

export function parseInline(text) {
  const tokens = [];
  const pattern = /(\*\*([^*]+)\*\*|`([^`]+)`)/g;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) tokens.push({ type: 'text', text: text.slice(last, match.index) });
    if (match[2] !== undefined) tokens.push({ type: 'strong', text: match[2] });
    else tokens.push({ type: 'code', text: match[3] });
    last = match.index + match[0].length;
  }
  if (last < text.length) tokens.push({ type: 'text', text: text.slice(last) });
  return tokens;
}

function splitRow(line) {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => parseInline(cell.trim()));
}

export function parseMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === '') { i += 1; continue; }

    if (line.trim().startsWith('```')) {
      const body = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) body.push(lines[i++]);
      i += 1;
      blocks.push({ type: 'code', text: body.join('\n') });
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      blocks.push({ type: 'heading', level: heading[1].length, inlines: parseInline(heading[2]) });
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) { blocks.push({ type: 'hr' }); i += 1; continue; }

    if (TABLE_RE.test(line) && i + 1 < lines.length && TABLE_DIVIDER_RE.test(lines[i + 1])) {
      const header = splitRow(line);
      const rows = [];
      i += 2;
      while (i < lines.length && TABLE_RE.test(lines[i])) rows.push(splitRow(lines[i++]));
      blocks.push({ type: 'table', header, rows });
      continue;
    }

    if (BULLET_RE.test(line) || ORDERED_RE.test(line)) {
      const ordered = !BULLET_RE.test(line);
      const re = ordered ? ORDERED_RE : BULLET_RE;
      const items = [];
      while (i < lines.length && re.test(lines[i])) items.push(parseInline(re.exec(lines[i++])[1]));
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    if (line.trimStart().startsWith('>')) {
      const body = [];
      while (i < lines.length && lines[i].trimStart().startsWith('>')) body.push(lines[i++].trimStart().replace(/^>\s?/, ''));
      blocks.push({ type: 'quote', lines: body.map(parseInline) });
      continue;
    }

    const body = [];
    while (
      i < lines.length && lines[i].trim() !== '' && !HEADING_RE.test(lines[i]) && !HR_RE.test(lines[i]) &&
      !BULLET_RE.test(lines[i]) && !ORDERED_RE.test(lines[i]) && !TABLE_RE.test(lines[i]) &&
      !lines[i].trim().startsWith('```') && !lines[i].trimStart().startsWith('>')
    ) body.push(lines[i++]);
    blocks.push({ type: 'paragraph', lines: body.map(parseInline) });
  }
  return blocks;
}

function appendInlines(doc, parent, tokens) {
  for (const token of tokens) {
    if (token.type === 'text') {
      parent.appendChild(doc.createTextNode(token.text));
    } else {
      const node = doc.createElement(token.type === 'strong' ? 'strong' : 'code');
      node.textContent = token.text;
      parent.appendChild(node);
    }
  }
  return parent;
}

function appendLines(doc, parent, lines) {
  lines.forEach((tokens, index) => {
    if (index > 0) parent.appendChild(doc.createElement('br'));
    appendInlines(doc, parent, tokens);
  });
  return parent;
}

export function renderMarkdown(source, doc = globalThis.document) {
  const fragment = doc.createDocumentFragment();
  for (const block of parseMarkdown(source)) {
    let node;
    switch (block.type) {
      case 'heading':
        node = appendInlines(doc, doc.createElement(`h${Math.min(block.level + 2, 6)}`), block.inlines);
        break;
      case 'paragraph':
        node = appendLines(doc, doc.createElement('p'), block.lines);
        break;
      case 'quote':
        node = appendLines(doc, doc.createElement('blockquote'), block.lines);
        break;
      case 'list':
        node = doc.createElement(block.ordered ? 'ol' : 'ul');
        for (const item of block.items) node.appendChild(appendInlines(doc, doc.createElement('li'), item));
        break;
      case 'table': {
        node = doc.createElement('div');
        node.className = 'table-wrap';
        const table = doc.createElement('table');
        const head = doc.createElement('tr');
        for (const cell of block.header) head.appendChild(appendInlines(doc, doc.createElement('th'), cell));
        const thead = doc.createElement('thead');
        thead.appendChild(head);
        const tbody = doc.createElement('tbody');
        for (const row of block.rows) {
          const tr = doc.createElement('tr');
          for (const cell of row) tr.appendChild(appendInlines(doc, doc.createElement('td'), cell));
          tbody.appendChild(tr);
        }
        table.appendChild(thead);
        table.appendChild(tbody);
        node.appendChild(table);
        break;
      }
      case 'code': {
        node = doc.createElement('pre');
        const code = doc.createElement('code');
        code.textContent = block.text;
        node.appendChild(code);
        break;
      }
      default:
        node = doc.createElement('hr');
    }
    fragment.appendChild(node);
  }
  return fragment;
}
