import { createRequire } from 'node:module';
import { test, expect } from '@playwright/test';
import { axeViolations } from '../../shared/dust-wave-platform/packages/test-core/src/rendering.js';
import { pages, preparePage } from './pages.mjs';

const scriptPath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

for (const entry of pages) {
  test(`${entry.id} accessibility`, async ({ page }) => {
    await preparePage(page, entry.path);
    expect(await axeViolations(page, { scriptPath, tags })).toEqual([]);
  });
}
