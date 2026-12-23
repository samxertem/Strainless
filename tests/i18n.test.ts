// Every text in the interface has a Turkish version, with the same {places} in it.
import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { TR } from '../src/lib/tr';

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? sources(`${dir}/${f.name}`) : /\.tsx?$/.test(f.name) && f.name !== 'tr.ts' ? [`${dir}/${f.name}`] : []));

const STRING = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"`;
const value = (literal: string) => literal.slice(1, -1).replace(/\\(.)/g, '$1');

/** Texts inside t(…), tr(…) and tn(…), and in tables of labels that are translated when shown. */
export function usedTexts(): Map<string, string> {
  const used = new Map<string, string>();
  for (const file of sources('src')) {
    const code = readFileSync(file, 'utf8');
    for (const call of code.matchAll(/(?<![\w.])(?:t|tr|tn|translate|say|T)\(/g)) {
      // The arguments up to the matching bracket.
      let depth = 1;
      let at = call.index + call[0].length;
      const from = at;
      let quote = '';
      for (; at < code.length && depth > 0; at++) {
        const c = code[at];
        if (quote) { if (c === '\\') at++; else if (c === quote) quote = ''; }
        else if (c === "'" || c === '"' || c === '`') quote = c;
        else if (c === '(') depth++;
        else if (c === ')') depth--;
      }
      // Without the values ({ n: … }) and comparisons, which aren't texts.
      const args = code.slice(from, at - 1).replace(/,\s*\{[^]*$/, '').replace(new RegExp(`(?:===|!==)\\s*(?:${STRING})`, 'g'), '').replace(new RegExp(String.raw`\((?:${STRING})\)`, 'g'), '');
      for (const s of args.matchAll(new RegExp(STRING, 'g'))) if (/\p{L}{2}/u.test(value(s[0]))) used.set(value(s[0]), file);
    }
  }
  return used;
}

test('every text has a Turkish version', () => {
  const missing = [...usedTexts()].filter(([text]) => !(text in TR)).map(([text, file]) => `${file}: ${text}`);
  expect(missing).toEqual([]);
});

test('translations keep their places', () => {
  const places = (s: string) => [...new Set(s.match(/\{\w+\}/g))].sort().join();
  // Turkish needs no number where the English is singular ("1 file"), so only extra places are wrong.
  const wrong = Object.entries(TR).filter(([en, tr]) => places(tr) !== places(en) && places(tr).split(',').some((p) => p && !en.includes(p) && p !== '{n}'));
  expect(wrong).toEqual([]);
  const lost = Object.entries(TR).filter(([en, tr]) => (en.match(/\{\w+\}/g) ?? []).some((p) => !tr.includes(p)));
  expect(lost).toEqual([]);
});
