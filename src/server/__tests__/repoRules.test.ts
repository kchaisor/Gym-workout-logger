import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { APP_BASE } from '../static.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (file: string) => readFileSync(root + file, 'utf8');

describe('repo rules', () => {
  it('has a private Postgres app config that points at real scripts', () => {
    const config = JSON.parse(read('cursor-app.json'));
    expect(config).toMatchObject({
      visibility: 'private',
      healthcheck: '/api/health',
      database: 'postgres',
    });
    const { scripts } = JSON.parse(read('package.json'));
    expect(scripts).toHaveProperty('build');
    expect(scripts).toHaveProperty('start');
  });

  it('reads the signed-in viewer on the server and never in the browser', () => {
    const browser = readdirSync(`${root}src`, { encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => `src/${file}`);
    expect(browser.filter((file) => read(file).includes('cursor/identity'))).toEqual([]);
    expect(read('src/server/auth.ts')).toContain('cursor/identity');
  });

  it('serves the frontend from the address Vite builds it for', () => {
    expect(read('vite.config.ts')).toContain(`const base = '${APP_BASE}';`);
  });

  it('keeps the offline copy of the app away from the API', () => {
    const config = read('vite.config.ts');
    expect(config).toContain('navigateFallbackDenylist: [/^\\/api\\//]');
    // Caching answers at run time would show old workouts as if they were current.
    expect(config).not.toContain('runtimeCaching');
  });
});
