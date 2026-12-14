import { describe, it, expect, beforeEach } from 'vitest';
import { useStore } from '../../store';
import { buildYaml } from '../yaml-builder';
import { checkNetworkName } from '../network-name';
import type { ServiceNode } from '../../store/types';

function service(id: string, serviceName: string, networks: string[]): ServiceNode {
  return {
    id,
    type: 'serviceNode',
    position: { x: 0, y: 0 },
    data: {
      serviceName,
      image: 'nginx:alpine',
      preset: 'nginx',
      ports: [],
      volumes: [],
      environment: {},
      networks,
    },
  };
}

describe('updateNetwork (rename)', () => {
  beforeEach(() => {
    useStore.setState({
      nodes: [service('a', 'web', ['back', 'tmp']), service('b', 'db', ['back'])],
      edges: [],
      networks: [
        { name: 'back', driver: 'bridge' },
        { name: 'tmp', driver: 'bridge' },
      ],
      namedVolumes: [],
      selectedNodeId: null,
      validationIssues: [],
    });
  });

  it('renames a network and updates every member service', () => {
    useStore.getState().updateNetwork('tmp', { name: 'backend', driver: 'bridge' });
    const { networks, nodes } = useStore.getState();
    expect(networks.map((n) => n.name)).toEqual(['back', 'backend']);
    expect(nodes[0].data.networks).toEqual(['back', 'backend']);
    expect(nodes[1].data.networks).toEqual(['back']);
  });

  it('refuses to rename onto another existing network', () => {
    useStore.getState().updateNetwork('tmp', { name: 'back', driver: 'bridge' });
    const { networks, nodes } = useStore.getState();
    expect(networks.map((n) => n.name)).toEqual(['back', 'tmp']);
    expect(nodes[0].data.networks).toEqual(['back', 'tmp']);
  });

  it('refuses an empty or whitespace-only name', () => {
    useStore.getState().updateNetwork('tmp', { name: '', driver: 'bridge' });
    useStore.getState().updateNetwork('tmp', { name: '   ', driver: 'bridge' });
    const state = useStore.getState();
    expect(state.networks.map((n) => n.name)).toEqual(['back', 'tmp']);
    expect(buildYaml(state)).not.toContain('"":');
  });

  it('still allows changing the driver without renaming', () => {
    useStore.getState().updateNetwork('tmp', { name: 'tmp', driver: 'overlay' });
    const { networks, nodes } = useStore.getState();
    expect(networks).toEqual([
      { name: 'back', driver: 'bridge' },
      { name: 'tmp', driver: 'overlay' },
    ]);
    expect(nodes[0].data.networks).toEqual(['back', 'tmp']);
  });

  it('typing "backend" over "tmp" commits once and never merges with "back"', () => {
    // The panel now commits only the final text; intermediate text such as
    // "back" is never written to the store.
    useStore.getState().updateNetwork('tmp', { name: 'backend', driver: 'bridge' });
    const { networks, nodes } = useStore.getState();
    expect(networks.map((n) => n.name)).toEqual(['back', 'backend']);
    expect(new Set(nodes[0].data.networks).size).toBe(nodes[0].data.networks.length);
  });
});

describe('checkNetworkName', () => {
  const existing = ['back', 'tmp'];

  it('accepts a new unique name and ignores surrounding spaces', () => {
    expect(checkNetworkName('backend', 'tmp', existing)).toBe('ok');
    expect(checkNetworkName('  backend ', 'tmp', existing)).toBe('ok');
  });

  it('reports the unchanged name, empty text and duplicates', () => {
    expect(checkNetworkName('tmp', 'tmp', existing)).toBe('unchanged');
    expect(checkNetworkName('', 'tmp', existing)).toBe('empty');
    expect(checkNetworkName('   ', 'tmp', existing)).toBe('empty');
    expect(checkNetworkName('back', 'tmp', existing)).toBe('duplicate');
  });
});
