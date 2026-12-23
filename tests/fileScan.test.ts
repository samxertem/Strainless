import { describe, expect, it } from 'vitest';
import { pagesToScan, searchable } from '../src/lib/fileScan';

const word = (text: string, confidence: number) => ({ text, confidence });

describe('Pictures in the search index', () => {
  it('only reads pages without text, from where it stopped', () => {
    expect(pagesToScan(6, [0, 3], 0)).toEqual([1, 2, 4, 5]);
    expect(pagesToScan(6, [0, 3], 3)).toEqual([4, 5]);
    expect(pagesToScan(2, [], 2)).toEqual([]);
  });
  it('leaves out scraps', () => {
    expect(searchable([word('Laplace', 92), word('|~', 80), word('dönüşümü', 88), word('Ouiz', 90), word('xq', 20)])).toBe('Laplace dönüşümü Quiz');
    expect(searchable([word('a', 90), word('7?', 90), word('ıl', 70)])).toBe('');
  });
});
