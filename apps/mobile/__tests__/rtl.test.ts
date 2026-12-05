/// <reference types="node" />
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

/**
 * Arabic and Urdu are right-to-left. Spacing must use start/end so layouts
 * mirror; physical left/right margins and padding are not allowed. (Absolute
 * left/right pairs that stretch full width are symmetric, and React Native
 * already swaps textAlign left/right in RTL.)
 */
describe('RTL-safe styles', () => {
  it('uses start/end instead of left/right margins and padding', () => {
    const offenders = files(join(__dirname, '../src')).flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .map((line, i) => ({ f, i: i + 1, line }))
        .filter(({ line }) => /\b(margin|padding)(Left|Right)\b/.test(line))
        .map(({ f, i }) => `${f}:${i}`),
    );
    expect(offenders).toEqual([]);
  });
});
