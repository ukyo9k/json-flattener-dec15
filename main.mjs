// Fastest Nested JSON Flattener to Dotted CSV.
//
// Approach:
// - JSON.parse does the decoding (native, and it already yields exactly the
//   cell forms needed: decoded strings, numbers that stringify back to the
//   input's form, arrays that JSON.stringify to their compact text).
// - Column paths live in a trie keyed by single object keys, so a repeated
//   path costs one short-key lookup per level instead of building the full
//   dotted name and hashing it for every cell. The dotted name is built once,
//   when a trie node is first created. A key that itself contains dots is
//   split into segments on first sight, so {"a.b": 1} and {"a": {"b": 2}}
//   land on the same trie node and therefore the same column.
// - Each row's cells are recorded as (column index, cell text) pairs in one
//   flat array; after all rows, column names are sorted with JavaScript's
//   default sort (UTF-16 code-unit order) and each index is mapped to its
//   header position.
// - Sparse rows (few cells among many columns) are emitted by sorting their
//   few entries by header position and filling the gaps with cached runs of
//   commas, instead of allocating and joining a full-width array. Dense rows
//   use a holey array + join, where holes become empty cells.
// - Output is accumulated as a string and written in large chunks, so the
//   whole table is never materialised as one joined string plus a copy.

import { readdirSync, readFileSync, openSync, writeSync, closeSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const file = readdirSync(inDir)[0];
const rows = JSON.parse(readFileSync(inDir + '/' + file, 'utf8'));

// Quote a field exactly when it holds a comma, a double quote, LF or CR;
// double any inner double quotes.
const NEEDS_QUOTES = /[",\n\r]/;
function quote(s) {
  return NEEDS_QUOTES.test(s)
    ? (s.includes('"') ? '"' + s.replaceAll('"', '""') + '"' : '"' + s + '"')
    : s;
}

const names = []; // column index -> dotted name, in first-seen order
const colIdx = Object.create(null); // dotted name -> column index
// Trie node: i = column index (-1 until a leaf lands here),
// c = null-prototype map from key segment to child node, n = dotted name
// (null only at the root, so a key segment that is empty — from a key like
// ".dot" or ".." — still builds the right name).
const root = { i: -1, c: Object.create(null), n: null };

function makeNode(node, k) {
  const ch = { i: -1, c: Object.create(null), n: node.n === null ? k : node.n + '.' + k };
  node.c[k] = ch;
  return ch;
}

// First sight of a key under `node`. A dotted key is split so it shares
// nodes (and columns) with the equivalent nested path.
function createChild(node, k) {
  if (k.includes('.')) {
    const segs = k.split('.');
    for (let s = 0; s < segs.length; s++) {
      let ch = node.c[segs[s]];
      if (ch === undefined) ch = makeNode(node, segs[s]);
      node = ch;
    }
    return node;
  }
  return makeNode(node, k);
}

const pairs = []; // flat [columnIndex, cellText, columnIndex, cellText, ...]
const starts = new Array(rows.length + 1); // pair offset where each row begins

function walk(obj, node) {
  for (const k in obj) {
    const v = obj[k];
    let ch = node.c[k];
    if (ch === undefined) ch = createChild(node, k);
    const t = typeof v;
    if (t === 'object' && v !== null && !Array.isArray(v)) {
      walk(v, ch); // nested object: flatten; an empty one adds nothing
      continue;
    }
    let idx = ch.i;
    if (idx < 0) {
      idx = names.length;
      ch.i = idx;
      names.push(ch.n);
      colIdx[ch.n] = idx;
    }
    let cell;
    if (t === 'string') cell = quote(v);
    else if (t === 'number') cell = '' + v; // same text as JSON.stringify
    else if (t !== 'object') cell = v ? 'true' : 'false';
    else if (v === null) cell = ''; // null names its column, writes empty
    else {
      // Array: compact JSON text, never flattened. It can hold commas and
      // quotes but never a raw LF/CR, so only those two trigger quoting.
      const s = JSON.stringify(v);
      cell = s.includes('"')
        ? '"' + s.replaceAll('"', '""') + '"'
        : (s.includes(',') ? '"' + s + '"' : s);
    }
    pairs.push(idx, cell);
  }
}

for (let i = 0; i < rows.length; i++) {
  starts[i] = pairs.length;
  walk(rows[i], root);
}
starts[rows.length] = pairs.length;

const sorted = names.slice().sort(); // default sort: UTF-16 code units
const n = names.length;
const pos = new Array(n); // column index -> header position
for (let i = 0; i < n; i++) pos[colIdx[sorted[i]]] = i;

const commas = ['']; // cache of comma runs by length
function commaRun(g) {
  let s = commas[g];
  if (s === undefined) {
    s = ','.repeat(g);
    commas[g] = s;
  }
  return s;
}

function rowLine(a, b) {
  const m = (b - a) / 2;
  if (m > 0 && m * 6 < n) {
    // Sparse row: sort its entries by header position (insertion sort,
    // m is small), then fill gaps with comma runs.
    for (let i = a; i < b; i += 2) pairs[i] = pos[pairs[i]];
    for (let i = a + 2; i < b; i += 2) {
      const pv = pairs[i];
      const cv = pairs[i + 1];
      let j = i - 2;
      while (j >= a && pairs[j] > pv) {
        pairs[j + 2] = pairs[j];
        pairs[j + 3] = pairs[j + 1];
        j -= 2;
      }
      pairs[j + 2] = pv;
      pairs[j + 3] = cv;
    }
    let line = '';
    let cur = 0; // next header position not yet written
    for (let i = a; i < b; i += 2) {
      line += commaRun(pairs[i] - cur + (i > a ? 1 : 0)) + pairs[i + 1];
      cur = pairs[i] + 1;
    }
    return line + commaRun(n - cur);
  }
  const cells = new Array(n); // holes join as empty cells
  for (let i = a; i < b; i += 2) cells[pos[pairs[i]]] = pairs[i + 1];
  return cells.join(',');
}

const outPath = outDir + '/' + (file.endsWith('.in') ? file.slice(0, -3) + '.out' : file + '.out');
const fd = openSync(outPath, 'w');
let out = sorted.map(quote).join(',') + '\n'; // header line is always written
for (let r = 0; r < rows.length; r++) {
  out += rowLine(starts[r], starts[r + 1]) + '\n';
  if (out.length > 262144) {
    writeSync(fd, out);
    out = '';
  }
}
if (out) writeSync(fd, out);
closeSync(fd);
