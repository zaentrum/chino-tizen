// The screen tests' goldens see the theme's surfaces and borders: the colour
// threshold of playwright.config.ts lies under every step between two of
// them, so that one drawn in place of another - a row without its tile, a
// card without its border - counts as different pixels.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import playwright from '../playwright.config.ts';
import tailwind from '../tailwind.config.ts';

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

const yiq = ([r, g, b]) => [
  r * 0.29889531 + g * 0.58662247 + b * 0.11448223,
  r * 0.59597799 - g * 0.2741761 - b * 0.32180189,
  r * 0.21147017 - g * 0.52261711 + b * 0.31114694,
];

/** How far apart two colours are as the comparison measures it (pixelmatch,
 *  as Playwright carries it): it sees them where this is over the threshold. */
function step(a, b) {
  const [p, q] = [yiq(rgb(a)), yiq(rgb(b))];
  const delta = [0.5053, 0.299, 0.1957].reduce((sum, weight, i) => sum + weight * (p[i] - q[i]) ** 2, 0);
  return Math.sqrt(delta / 35215);
}

const SURFACES = ['bg', 'bg-2', 'surface', 'surface-2', 'border', 'border-2'];

test("a golden tells each of the theme's surfaces and borders from the others", () => {
  const colors = tailwind.theme.extend.colors;
  const { threshold } = playwright.expect.toHaveScreenshot;
  assert.equal(typeof threshold, 'number', 'the threshold is set, not the default of 0.2');
  for (const [i, a] of SURFACES.entries()) {
    for (const b of SURFACES.slice(i + 1)) {
      const apart = step(colors[a], colors[b]);
      assert.ok(apart > threshold, `${a} and ${b} are ${apart.toFixed(4)} apart, not over the threshold of ${threshold}`);
    }
  }
});
