import { describe, it, expect } from 'vitest';
import { handleGenerateCompose, resolveServiceConfig } from '../src/tools/generate-compose';

describe('resolveServiceConfig', () => {
  it('uses preset defaults for the built-in presets', () => {
    const { preset, data } = resolveServiceConfig('postgres');
    expect(preset).toBe('postgres');
    expect(data.image).toBe('postgres:16-alpine');
  });

  it('resolves other services from the service registry', () => {
    const { preset, data } = resolveServiceConfig('pgadmin');
    expect(preset).toBe('custom');
    expect(data.image).toBe('dpage/pgadmin4');
    expect(data.ports).toEqual([{ host: '5050', container: '80' }]);
    expect(data.environment).toHaveProperty('PGADMIN_DEFAULT_EMAIL');
  });

  it('maps the recommendation graph key "mongo" to the "mongodb" registry entry', () => {
    expect(resolveServiceConfig('mongo').data.image).toBe('mongo:7');
    expect(resolveServiceConfig('mongodb').data.image).toBe('mongo:7');
  });

  it('falls back to the name as image for unknown services', () => {
    expect(resolveServiceConfig('myapp')).toEqual({
      preset: 'custom',
      data: { image: 'myapp', ports: [] },
    });
  });
});

describe('handleGenerateCompose with registry services', () => {
  it('includes registry ports and environment in the generated YAML', async () => {
    const result = await handleGenerateCompose({ services: ['mongo', 'grafana'] });
    expect(result.yaml).toContain('image: mongo:7');
    expect(result.yaml).toContain('27017:27017');
    expect(result.yaml).toContain('MONGO_INITDB_ROOT_USERNAME');
    expect(result.yaml).toContain('image: grafana/grafana');
  });
});
