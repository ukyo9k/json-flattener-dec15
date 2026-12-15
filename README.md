# Fastest Nested JSON Flattener to Dotted CSV

[![make.fun · u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/ukyo9k/json-flattener-dec15/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/ukyo9k/json-flattener-dec15/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

Entry for the make.fun bounty
[Fastest Nested JSON Flattener to Dotted CSV](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce):
flatten a JSON array of objects into one CSV table, nested objects becoming
dotted column names, arrays kept as compact JSON text, columns sorted in
JavaScript's default string order, LF line ends, quoting only where a field
holds a comma, a double quote, LF or CR.

`main.ts` is a one-line entry that loads `main.mjs` (Node 22 runs it as-is).
The program reads the single file in `$MAKEFUN_INPUT_DIR` (fallback `/input`)
and writes the matching `.out` file in `$MAKEFUN_OUTPUT_DIR` (fallback
`/output`).

## Approach

- `JSON.parse` does the decoding natively; parsed values already have the
  exact cell forms required (decoded strings, numbers that stringify back
  to the input's form, arrays that `JSON.stringify` to their compact text).
- Column paths live in a **trie keyed by single object keys**, so a repeated
  path costs one short-key lookup per level instead of building and hashing
  the full dotted name for every cell. The dotted name is built once, when a
  trie node is first created. A key that itself contains dots is split into
  segments on first sight, so `{"a.b": 1}` and `{"a": {"b": 2}}` land on the
  same trie node and therefore the same column; null-prototype maps keep
  `__proto__` / `constructor` keys safe.
- Each row's cells are recorded as `(column index, cell text)` pairs in one
  flat array. After all rows, names are sorted with the default `sort()`
  (UTF-16 code-unit order) and each index is mapped to its header position.
- **Sparse rows** (few cells among many columns) are emitted by sorting their
  few entries by header position and filling gaps with cached comma runs,
  instead of allocating and joining a full-width array; dense rows use a
  holey array + `join`, where holes become empty cells.
- Output is accumulated as a string and written in large chunks, so the
  whole table is never materialised as one joined string plus a copy.

## Testing

All five public examples from the kit (brief, edges, empty, no-columns,
practice) match the reference outputs byte for byte. Hand-written edge cases
cover dotted keys colliding with nested paths, `__proto__`/`constructor`
keys, empty-segment keys (`.dot`, `..`), null vs empty object vs empty
array, exponent-form numbers, quoting of commas/quotes/LF/CR (and not of
padding or tabs), UTF-16 sort order (capitals, digits, emoji vs U+E000 vs
fullwidth), mixed shapes for one key, 30-level nesting, and wide sparse
tables. A seeded fuzzer also compares against an independent naive
implementation over hundreds of generated inputs.
