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
      database: { type: 'postgres' },
    });
    const { scripts } = JSON.parse(read('package.json'));
    expect(scripts).toHaveProperty('build');
    expect(scripts).toHaveProperty('start');
  });

  it('never mentions cursor/identity in app code or config', () => {
    const sources = readdirSync(`${root}src`, { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('repoRules.test.ts'))
      .map((file) => `src/${file}`);
    const offenders = ['cursor-app.json', 'package.json', ...sources].filter((file) =>
      read(file).includes('cursor/identity'),
    );
    expect(offenders).toEqual([]);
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
