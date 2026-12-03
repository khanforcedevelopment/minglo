import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checksum, loadMigrations } from '../src/migrator';

describe('loadMigrations', () => {
  it('loads and orders valid migration files', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'minglo-mig-'));
    await writeFile(path.join(dir, '20260102000000_second.sql'), 'SELECT 2;');
    await writeFile(path.join(dir, '20260101000000_first.sql'), 'SELECT 1;');
    const files = await loadMigrations(dir);
    expect(files.map((f) => f.name)).toEqual(['first', 'second']);
    expect(files[0]?.checksum).toBe(checksum('SELECT 1;'));
  });

  it('rejects badly named files', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'minglo-mig-'));
    await writeFile(path.join(dir, 'init.sql'), 'SELECT 1;');
    await expect(loadMigrations(dir)).rejects.toThrow(/Invalid migration file name/);
  });

  it('normalises line endings in checksums', () => {
    expect(checksum('a\r\nb')).toBe(checksum('a\nb'));
  });
});

describe('repository migrations', () => {
  it('are all validly named', async () => {
    const dir = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      '../../../database/migrations',
    );
    const files = await loadMigrations(dir);
    expect(files.length).toBeGreaterThan(0);
  });
});
