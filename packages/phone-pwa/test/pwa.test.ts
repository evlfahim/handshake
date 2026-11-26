import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');

describe('phone PWA shell', () => {
  it('index.html loads the compiled app module', () => {
    const html = readFileSync(join(root, 'public/index.html'), 'utf8');
    expect(html).toContain('./dist/app.js');
    expect(html).toContain('id="app"');
  });
  it('styles.css exists and is non-empty', () => {
    const css = readFileSync(join(root, 'public/styles.css'), 'utf8');
    expect(css.length).toBeGreaterThan(200);
  });
  it('src/app.ts exports PWA_VERSION and renders a shell', () => {
    const src = readFileSync(join(root, 'src/app.ts'), 'utf8');
    expect(src).toContain('export const PWA_VERSION');
    expect(src).toContain('renderPairScreen');
    expect(src).toContain('renderClipboard');
    expect(src).toContain('renderFiles');
    expect(src).toContain('renderCommands');
  });
  it('dev server script exists', () => {
    expect(existsSync(join(root, 'scripts/serve.mjs'))).toBe(true);
  });
});
