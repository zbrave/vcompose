import { beforeEach, describe, expect, it } from 'vitest';
import {
  dependencyDirection,
  dependencyTier,
  dependencyTierOfService,
} from '../dependency-direction';
import { findDependencyCycles, validate } from '../validator';
import { buildYaml } from '../yaml-builder';
import { useStore } from '../../store';
import graph from '../../data/recommendation-graph.json';
import type { DependencyEdge, ServiceNode } from '../../store/types';
import type { RecommendationGraph } from '../recommendation-types';

const makeNode = (id: string, serviceName: string): ServiceNode => ({
  id,
  type: 'serviceNode',
  position: { x: 0, y: 0 },
  data: {
    serviceName,
    image: 'some-image',
    preset: 'custom',
    ports: [],
    volumes: [],
    environment: {},
    networks: [],
  },
});

const edge = (dependency: string, dependent: string): DependencyEdge => ({
  id: `${dependency}-${dependent}`,
  source: dependency,
  target: dependent,
  type: 'dependencyEdge',
});

describe('dependencyDirection', () => {
  it('makes the app depend on its database and cache', () => {
    expect(dependencyDirection('node', 'postgres')).toBe('first-depends-on-second');
    expect(dependencyDirection('postgres', 'node')).toBe('second-depends-on-first');
    expect(dependencyDirection('node', 'redis')).toBe('first-depends-on-second');
    expect(dependencyDirection('node', 'mongo')).toBe('first-depends-on-second');
    expect(dependencyDirection('rabbitmq', 'node')).toBe('second-depends-on-first');
  });

  it('makes the reverse proxy depend on the app', () => {
    expect(dependencyDirection('nginx', 'node')).toBe('first-depends-on-second');
    expect(dependencyDirection('node', 'nginx')).toBe('second-depends-on-first');
  });

  it('makes admin tools depend on the service they manage', () => {
    expect(dependencyDirection('postgres', 'pgadmin')).toBe('second-depends-on-first');
    expect(dependencyDirection('postgres', 'adminer')).toBe('second-depends-on-first');
    expect(dependencyDirection('mongo', 'mongo-express')).toBe('second-depends-on-first');
    expect(dependencyDirection('redis', 'redis-commander')).toBe('second-depends-on-first');
    expect(dependencyDirection('elasticsearch', 'kibana')).toBe('second-depends-on-first');
    expect(dependencyDirection('elasticsearch', 'logstash')).toBe('second-depends-on-first');
    expect(dependencyDirection('nginx', 'certbot')).toBe('second-depends-on-first');
  });

  it('gives no direction to two data stores or to unknown services', () => {
    expect(dependencyDirection('postgres', 'redis')).toBe('none');
    expect(dependencyDirection('redis', 'postgres')).toBe('none');
    expect(dependencyDirection('node', 'my-own-service')).toBe('none');
  });

  it('knows every service named in the recommendation graph', () => {
    const recGraph = graph as RecommendationGraph;
    for (const [key, entry] of Object.entries(recGraph)) {
      if (key === 'custom') continue;
      expect(dependencyTier(key), key).not.toBeNull();
      for (const recommended of entry.recommends) {
        expect(dependencyTier(recommended), recommended).not.toBeNull();
      }
    }
  });

  it('never orders a recommended pair in both directions', () => {
    const recGraph = graph as RecommendationGraph;
    for (const [key, entry] of Object.entries(recGraph)) {
      for (const recommended of entry.recommends) {
        const forward = dependencyDirection(key, recommended);
        const backward = dependencyDirection(recommended, key);
        if (forward === 'none') {
          expect(backward).toBe('none');
        } else {
          expect(backward).not.toBe(forward);
          expect(backward).not.toBe('none');
        }
      }
    }
  });

  it('reads the tier of a canvas service from its preset or image', () => {
    expect(dependencyTierOfService({ preset: 'postgres', image: 'postgres:16-alpine' })).toBe(0);
    expect(dependencyTierOfService({ preset: 'custom', image: 'mongo:7' })).toBe(0);
    expect(dependencyTierOfService({ preset: 'custom', image: 'dpage/pgadmin4:latest' })).toBe(3);
    expect(dependencyTierOfService({ preset: 'custom', image: 'my-company/api:1.2' })).toBeNull();
  });
});

describe('addRecommendedNode direction', () => {
  beforeEach(() => {
    useStore.setState({
      nodes: [],
      edges: [],
      networks: [],
      namedVolumes: [],
      selectedNodeId: null,
      validationIssues: [],
    });
  });

  const dependsOnOf = (serviceName: string): string[] => {
    const { nodes, edges } = useStore.getState();
    const node = nodes.find((n) => n.data.serviceName === serviceName)!;
    return edges
      .filter((e) => e.target === node.id)
      .map((e) => nodes.find((n) => n.id === e.source)!.data.serviceName);
  };

  it('makes the selected app depend on a recommended database', () => {
    useStore.getState().addNode('node', { x: 0, y: 0 });
    const app = useStore.getState().nodes[0];
    useStore.getState().addRecommendedNode('postgres', app.id, { x: 200, y: 0 });

    const db = useStore.getState().nodes[1];
    expect(dependsOnOf(app.data.serviceName)).toEqual([db.data.serviceName]);
    expect(dependsOnOf(db.data.serviceName)).toEqual([]);

    const state = useStore.getState();
    const yaml = buildYaml(state);
    const dbBlock = yaml.slice(yaml.indexOf(`  ${db.data.serviceName}:`));
    expect(dbBlock.split('\n  ' + app.data.serviceName + ':')[0]).not.toContain('depends_on');
  });

  it('makes a recommended admin tool depend on the selected database', () => {
    useStore.getState().addNode('postgres', { x: 0, y: 0 });
    const db = useStore.getState().nodes[0];
    useStore.getState().addRecommendedNode('pgadmin', db.id, { x: 200, y: 0 });

    const admin = useStore.getState().nodes[1];
    expect(dependsOnOf(admin.data.serviceName)).toEqual([db.data.serviceName]);
    expect(dependsOnOf(db.data.serviceName)).toEqual([]);
  });

  it('makes a recommended app depend on the selected database', () => {
    useStore.getState().addNode('postgres', { x: 0, y: 0 });
    const db = useStore.getState().nodes[0];
    useStore.getState().addRecommendedNode('node', db.id, { x: 200, y: 0 });

    const app = useStore.getState().nodes[1];
    expect(dependsOnOf(app.data.serviceName)).toEqual([db.data.serviceName]);
  });

  it('adds no dependency between two data stores but still shares the network', () => {
    useStore.getState().addNode('postgres', { x: 0, y: 0 });
    const db = useStore.getState().nodes[0];
    useStore.getState().addRecommendedNode('redis', db.id, { x: 200, y: 0 });

    const state = useStore.getState();
    expect(state.nodes).toHaveLength(2);
    expect(state.edges).toHaveLength(0);
    expect(state.nodes.every((n) => n.data.networks.includes('default'))).toBe(true);
  });
});

describe('depends_on cycle validation', () => {
  it('reports no cycle for a plain chain', () => {
    const nodes = [makeNode('a', 'proxy'), makeNode('b', 'app'), makeNode('c', 'db')];
    const edges = [edge('c', 'b'), edge('b', 'a')];
    expect(findDependencyCycles(nodes, edges)).toEqual([]);
    expect(validate({ nodes, edges }).filter((i) => i.field === 'depends_on')).toEqual([]);
  });

  it('reports two services that depend on each other', () => {
    const nodes = [makeNode('a', 'app'), makeNode('b', 'db')];
    const edges = [edge('a', 'b'), edge('b', 'a')];
    const issues = validate({ nodes, edges }).filter((i) => i.field === 'depends_on');

    expect(issues).toHaveLength(2);
    expect(issues.every((i) => i.severity === 'error')).toBe(true);
    expect(issues.map((i) => i.nodeId).sort()).toEqual(['a', 'b']);
    expect(issues[0].message).toContain('app -> db -> app');
  });

  it('reports a longer loop and leaves services outside it alone', () => {
    const nodes = [
      makeNode('a', 'one'),
      makeNode('b', 'two'),
      makeNode('c', 'three'),
      makeNode('d', 'outside'),
    ];
    // one depends on two, two on three, three on one; outside depends on one
    const edges = [edge('b', 'a'), edge('c', 'b'), edge('a', 'c'), edge('a', 'd')];
    const issues = validate({ nodes, edges }).filter((i) => i.field === 'depends_on');

    expect(issues.map((i) => i.nodeId).sort()).toEqual(['a', 'b', 'c']);
    expect(issues.find((i) => i.nodeId === 'a')!.message).toContain('one -> two -> three -> one');
  });

  it('reports a service that depends on itself', () => {
    const nodes = [makeNode('a', 'app')];
    const issues = validate({ nodes, edges: [edge('a', 'a')] }).filter(
      (i) => i.field === 'depends_on',
    );
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('app -> app');
  });

  it('ignores edges that point at missing services', () => {
    const nodes = [makeNode('a', 'app')];
    expect(findDependencyCycles(nodes, [edge('ghost', 'a'), edge('a', 'ghost')])).toEqual([]);
  });
});
