import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// SPEC 115: Flycam colours come from the shared theme tokens only.
test('flycam.css uses theme tokens, no literal colours', () => {
  const css = readFileSync(new URL('../apps/web/src/flycam/flycam.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const literal = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab|lch)\(|(?<![\w-])(?:white|black|red|green|blue|gray|grey|orange|yellow|silver)(?![\w-])/gi;
  assert.deepEqual(css.match(literal) ?? [], []);
});
