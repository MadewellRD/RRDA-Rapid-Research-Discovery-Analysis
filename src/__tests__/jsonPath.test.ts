import { describe, it, expect } from 'vitest';
import { parseJsonPath, queryJsonPath, queryFirst, queryItems, JsonPathSyntaxError } from '../scanners/support/jsonPath.js';

const doc = {
  data: {
    items: [
      { title: 'A', 'weird key': 1, links: { html: 'https://a' }, tags: ['x', 'y'] },
      { title: 'B', 'weird key': 2, links: { html: 'https://b' }, tags: [] },
    ],
    next: 'c2',
  },
};

describe('jsonPath subset (UPG-06)', () => {
  it('resolves dotted, bracket-quoted, index and negative index segments', () => {
    expect(queryFirst(doc, '$.data.items[0].title')).toBe('A');
    expect(queryFirst(doc, "$.data.items[1]['weird key']")).toBe(2);
    expect(queryFirst(doc, '$["data"].items[-1].links.html')).toBe('https://b');
    expect(queryFirst(doc, '$.data.next')).toBe('c2');
  });

  it('expands wildcards over arrays and object values', () => {
    expect(queryJsonPath(doc, '$.data.items[*].title')).toEqual(['A', 'B']);
    expect(queryJsonPath(doc, '$.data.items[0].links.*')).toEqual(['https://a']);
  });

  it('queryItems unwraps a single array match and passes wildcard matches through', () => {
    expect(queryItems(doc, '$.data.items')).toHaveLength(2);
    expect(queryItems(doc, '$.data.items[*]')).toHaveLength(2);
    expect(queryItems([1, 2, 3], '$')).toEqual([1, 2, 3]);
  });

  it('returns no match rather than throwing on missing paths and type mismatches', () => {
    expect(queryJsonPath(doc, '$.nope.deeper')).toEqual([]);
    expect(queryJsonPath(doc, '$.data.next[0]')).toEqual([]);
    expect(queryJsonPath(doc, '$.data.items[9]')).toEqual([]);
  });

  it('does not walk the prototype chain', () => {
    expect(queryJsonPath({}, '$.constructor')).toEqual([]);
    expect(queryJsonPath({}, '$.__proto__')).toEqual([]);
  });

  it.each([
    ['', 'empty'],
    ['data.items', 'must start with $'],
    ['$..title', 'recursive descent'],
    ['$.items[?(@.x)]', 'expected index'],
    ['$.items[0', 'expected index'],
    ["$['open", 'unterminated'],
    ['$.a b', 'unexpected'],
  ])('rejects unsupported or malformed expression %j', (expr, fragment) => {
    expect(() => parseJsonPath(expr)).toThrow(JsonPathSyntaxError);
    expect(() => parseJsonPath(expr)).toThrow(fragment);
  });
});
