import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../db/migrate.js';

const connectionString = process.env.TEST_DATABASE_URL;

describe.skipIf(!connectionString)('migrate (postgres)', () => {
  const schema = `test_${randomUUID().replaceAll('-', '')}`;
  let pool: pg.Pool;
  let folder: string;

  beforeEach(async () => {
    pool = new pg.Pool({ connectionString, options: `-c search_path=${schema}` });
    await pool.query(`CREATE SCHEMA ${schema}`);
    folder = await mkdtemp(path.join(tmpdir(), 'gym-migrations-'));
  });
  afterEach(async () => {
    await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    await pool.end();
    await rm(folder, { recursive: true });
  });

  it('applies the real schema once, even when two servers start together', async () => {
    const runs = await Promise.all([migrate(pool), migrate(pool)]);
    expect(runs.flat()).toEqual(['001_initial_schema.sql']);
    expect(await migrate(pool)).toEqual([]);
  });

  it('applies new files in order and keeps nothing from a failed run', async () => {
    await writeFile(path.join(folder, '001_a.sql'), 'CREATE TABLE a (id INT);');
    expect(await migrate(pool, folder)).toEqual(['001_a.sql']);

    await writeFile(path.join(folder, '002_b.sql'), 'CREATE TABLE b (id INT);');
    await writeFile(path.join(folder, '003_bad.sql'), 'CREATE TABEL c (id INT);');
    await expect(migrate(pool, folder)).rejects.toThrow('syntax error');

    await writeFile(path.join(folder, '003_bad.sql'), 'CREATE TABLE c (id INT);');
    expect(await migrate(pool, folder)).toEqual(['002_b.sql', '003_bad.sql']);
  });
});
