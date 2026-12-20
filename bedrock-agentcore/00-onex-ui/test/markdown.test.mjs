import assert from 'node:assert/strict';
import test from 'node:test';
import { parseInline, parseMarkdown, renderMarkdown } from '../public/js/markdown.js';

test('inline bold and code', () => {
  assert.deepEqual(parseInline('Có **3 ticket** quá hạn: `TK-000001`'), [
    { type: 'text', text: 'Có ' }, { type: 'strong', text: '3 ticket' },
    { type: 'text', text: ' quá hạn: ' }, { type: 'code', text: 'TK-000001' }
  ]);
});

test('blocks: heading, list, table, quote, rule, code, paragraph', () => {
  const blocks = parseMarkdown([
    '### Tổng quan', '- Mở: 3', '- Đang xử lý: 3', '', '1. TK-000001', '2. TK-000003', '',
    '| ID | Trạng thái |', '|---|:---:|', '| TK-000001 | Đang xử lý |', '',
    '> Lưu ý', '---', '```', '<b>x</b>', '```', 'Dòng 1', 'Dòng 2'
  ].join('\n'));
  assert.deepEqual(blocks.map((b) => b.type), ['heading', 'list', 'list', 'table', 'quote', 'hr', 'code', 'paragraph']);
  assert.equal(blocks[1].ordered, false);
  assert.equal(blocks[2].ordered, true);
  assert.equal(blocks[3].rows.length, 1);
  assert.equal(blocks[3].header.length, 2);
  assert.equal(blocks[6].text, '<b>x</b>');
  assert.equal(blocks[7].lines.length, 2);
});

class Node {
  constructor(tag, text) { this.tagName = tag; this.text = text; this.children = []; this.className = ''; }
  appendChild(child) { this.children.push(child); return child; }
  set textContent(value) { this.children = [new Node('#text', String(value))]; }
  get textContent() { return this.tagName === '#text' ? this.text : this.children.map((c) => c.textContent).join(''); }
}
const fakeDoc = {
  createElement: (tag) => new Node(tag),
  createTextNode: (text) => new Node('#text', text),
  createDocumentFragment: () => new Node('#fragment')
};

test('renders HTML-looking model output as text nodes, never markup', () => {
  const fragment = renderMarkdown('**<img src=x onerror=alert(1)>** <script>alert(1)</script>', fakeDoc);
  const p = fragment.children[0];
  assert.equal(p.tagName, 'p');
  assert.equal(p.children[0].tagName, 'strong');
  assert.equal(p.textContent, '<img src=x onerror=alert(1)> <script>alert(1)</script>');
  const tags = [];
  const walk = (n) => { tags.push(n.tagName); n.children.forEach(walk); };
  walk(fragment);
  assert.ok(!tags.includes('img') && !tags.includes('script'));
});

test('renders a table inside a scroll wrapper', () => {
  const fragment = renderMarkdown('| A | B |\n|---|---|\n| 1 | 2 |', fakeDoc);
  const wrap = fragment.children[0];
  assert.equal(wrap.className, 'table-wrap');
  assert.equal(wrap.children[0].tagName, 'table');
  assert.equal(wrap.textContent, 'AB12');
});
