import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { handleGenerateCompose } from '../src/tools/generate-compose';
import { handleValidateCompose } from '../src/tools/validate-compose';

type ComposeDoc = { services: Record<string, { depends_on?: string[] }> };

async function dependsOn(services: string[]): Promise<Record<string, string[]>> {
  const result = await handleGenerateCompose({ services });
  const doc = parse(result.yaml) as ComposeDoc;
  const out: Record<string, string[]> = {};
  for (const [name, svc] of Object.entries(doc.services)) {
    out[name] = [...(svc.depends_on ?? [])].sort();
  }
  return out;
}

describe('generate-compose dependency direction', () => {
  it('makes the app depend on the database, not the other way round', async () => {
    expect(await dependsOn(['node', 'postgres'])).toEqual({ node: ['postgres'], postgres: [] });
    expect(await dependsOn(['postgres', 'node'])).toEqual({ node: ['postgres'], postgres: [] });
  });

  it('handles app + database + cache without a cycle', async () => {
    expect(await dependsOn(['node', 'postgres', 'redis'])).toEqual({
      node: ['postgres', 'redis'],
      postgres: [],
      redis: [],
    });
  });

  it('puts the proxy in front of the app', async () => {
    const result = await dependsOn(['nginx', 'node', 'postgres']);
    expect(result.node).toEqual(['postgres']);
    expect(result.nginx).toContain('node');
    expect(result.postgres).toEqual([]);
  });

  it('makes admin tools depend on their database', async () => {
    expect(await dependsOn(['postgres', 'pgadmin'])).toEqual({
      pgadmin: ['postgres'],
      postgres: [],
    });
    expect(await dependsOn(['mongo', 'mongo-express', 'node'])).toEqual({
      mongo: [],
      'mongo-express': ['mongo'],
      node: ['mongo'],
    });
  });

  it('reports no validation error for any pair the graph recommends in both directions', async () => {
    const pairs = [
      ['node', 'postgres'],
      ['node', 'redis'],
      ['node', 'mongo'],
      ['nginx', 'node'],
      ['postgres', 'redis'],
    ];
    for (const pair of pairs) {
      const result = await handleGenerateCompose({ services: pair });
      expect(
        result.validation.filter((i) => i.severity === 'error'),
        pair.join('+'),
      ).toEqual([]);
      const check = await handleValidateCompose({ yaml: result.yaml });
      expect(check.valid, pair.join('+')).toBe(true);
    }
  });
});

describe('validate-compose cycle check', () => {
  it('rejects a file whose services depend on each other', async () => {
    const yaml = [
      'services:',
      '  app:',
      '    image: node:20-alpine',
      '    depends_on:',
      '      - db',
      '  db:',
      '    image: postgres:16-alpine',
      '    depends_on:',
      '      - app',
    ].join('\n');
    const result = await handleValidateCompose({ yaml });
    expect(result.valid).toBe(false);
    expect(
      result.issues.some(
        (i) => i.severity === 'error' && i.message.includes('Circular depends_on'),
      ),
    ).toBe(true);
  });
});
