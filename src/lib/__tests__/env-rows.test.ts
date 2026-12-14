import { describe, it, expect } from 'vitest';
import {
  duplicateRowIndexes,
  environmentToRows,
  rowsToEnvironment,
  sameEnvironment,
} from '../env-rows';
import type { EnvRow } from '../env-rows';
import { buildYaml } from '../yaml-builder';
import type { ServiceNode } from '../../store/types';

const POSTGRES_ENV = {
  POSTGRES_USER: 'user',
  POSTGRES_PASSWORD: 'password',
  POSTGRES_DB: 'db',
};

/** Types `text` into the name field of one row, one character at a time, like the panel does. */
function typeIntoKey(rows: EnvRow[], index: number, text: string): EnvRow[][] {
  const steps: EnvRow[][] = [];
  let current = rows;
  for (const char of text) {
    current = current.map((row, i) => (i === index ? { ...row, key: row.key + char } : row));
    steps.push(current);
  }
  return steps;
}

describe('env rows', () => {
  it('round-trips an environment record in order', () => {
    const rows = environmentToRows(POSTGRES_ENV);
    expect(rows.map((r) => r.key)).toEqual(['POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB']);
    expect(rowsToEnvironment(rows)).toEqual(POSTGRES_ENV);
    expect(sameEnvironment(rowsToEnvironment(rows), POSTGRES_ENV)).toBe(true);
  });

  it('typing into the first name only renames that variable and keeps its position', () => {
    const steps = typeIntoKey(environmentToRows(POSTGRES_ENV), 0, 'ABC');
    const result = rowsToEnvironment(steps[steps.length - 1]);
    expect(Object.entries(result)).toEqual([
      ['POSTGRES_USERABC', 'user'],
      ['POSTGRES_PASSWORD', 'password'],
      ['POSTGRES_DB', 'db'],
    ]);
    // every intermediate keystroke leaves the other variables untouched
    for (const step of steps) {
      const env = rowsToEnvironment(step);
      expect(env.POSTGRES_PASSWORD).toBe('password');
      expect(env.POSTGRES_DB).toBe('db');
      expect(Object.keys(env)).toHaveLength(3);
    }
  });

  it('typing a new name through an existing one never overwrites that variable', () => {
    const rows = [...environmentToRows(POSTGRES_ENV), { key: '', value: '' }];
    const steps = typeIntoKey(rows, 3, 'POSTGRES_DB_FILE');
    for (const step of steps) {
      expect(rowsToEnvironment(step).POSTGRES_DB).toBe('db');
      expect(step).toHaveLength(4); // the new row never disappears
    }
    const passingThrough = steps['POSTGRES_DB'.length - 1];
    expect(passingThrough[3].key).toBe('POSTGRES_DB');
    expect(duplicateRowIndexes(passingThrough)).toEqual(new Set([3]));

    const final = rowsToEnvironment(steps[steps.length - 1]);
    expect(final).toEqual({ ...POSTGRES_ENV, POSTGRES_DB_FILE: '' });
    expect(duplicateRowIndexes(steps[steps.length - 1]).size).toBe(0);
  });

  it('leaves out rows without a name', () => {
    const rows = [
      { key: '', value: '' },
      { key: '   ', value: 'orphan' },
      { key: 'DEBUG', value: '1' },
    ];
    expect(rowsToEnvironment(rows)).toEqual({ DEBUG: '1' });
    expect(duplicateRowIndexes(rows).size).toBe(0);
  });

  it('sameEnvironment compares values and order', () => {
    expect(sameEnvironment({ A: '1', B: '2' }, { A: '1', B: '2' })).toBe(true);
    expect(sameEnvironment({ A: '1', B: '2' }, { B: '2', A: '1' })).toBe(false);
    expect(sameEnvironment({ A: '1' }, { A: '2' })).toBe(false);
    expect(sameEnvironment({ A: '1' }, { A: '1', B: '2' })).toBe(false);
  });
});

describe('buildYaml environment', () => {
  const node = (environment: Record<string, string>): ServiceNode => ({
    id: 'a',
    type: 'serviceNode',
    position: { x: 0, y: 0 },
    data: {
      serviceName: 'db',
      image: 'postgres:16-alpine',
      preset: 'postgres',
      ports: [],
      volumes: [],
      environment,
      networks: [],
    },
  });
  const build = (environment: Record<string, string>) =>
    buildYaml({ nodes: [node(environment)], edges: [], networks: [], namedVolumes: [] });

  it('does not export a variable with an empty name', () => {
    const yaml = build({ '': '', POSTGRES_DB: 'db' });
    expect(yaml).not.toContain('"": ""');
    expect(yaml).toContain('POSTGRES_DB: db');
  });

  it('omits the environment block when only unnamed variables exist', () => {
    expect(build({ '': '' })).not.toContain('environment');
  });
});
