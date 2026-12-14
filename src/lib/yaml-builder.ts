import { formatPortMapping, formatVolumeMapping, isHostPath } from './compose-format';
import { stringify } from 'yaml';
import type { AppStore } from '../store/types';

type BuildYamlInput = Pick<AppStore, 'nodes' | 'edges' | 'networks' | 'namedVolumes'> &
  Partial<Pick<AppStore, 'topLevelExtra'>>;

export function buildYaml(store: BuildYamlInput): string {
  const { nodes, edges, networks, namedVolumes } = store;

  // Sort services alphabetically
  const sortedNodes = [...nodes].sort((a, b) =>
    a.data.serviceName.localeCompare(b.data.serviceName),
  );

  // Build services
  const services: Record<string, unknown> = {};
  for (const node of sortedNodes) {
    const svc: Record<string, unknown> = {};
    const extra = node.data.extra ?? {};
    // A service that is built from source needs no image
    if (node.data.image || !('build' in extra)) {
      svc.image = node.data.image || '';
    }

    // Ports
    if (node.data.ports.length > 0) {
      svc.ports = node.data.ports.map(formatPortMapping);
    }

    // Volumes
    if (node.data.volumes.length > 0) {
      svc.volumes = node.data.volumes.map(formatVolumeMapping);
    }

    // Environment
    if (Object.keys(node.data.environment).length > 0) {
      svc.environment = { ...node.data.environment };
    }

    // Healthcheck
    if (node.data.healthcheck) {
      const hc = node.data.healthcheck;
      svc.healthcheck = {
        test: ['CMD', ...hc.test.replace(/^CMD\s*/, '').split(/\s+/)],
        interval: hc.interval,
        timeout: hc.timeout,
        retries: hc.retries,
      };
    }

    // depends_on from edges
    const deps = edges
      .filter((e) => e.target === node.id)
      .map((e) => {
        const sourceNode = nodes.find((n) => n.id === e.source);
        return sourceNode?.data.serviceName;
      })
      .filter(Boolean) as string[];

    if (deps.length > 0) {
      svc.depends_on = deps;
    }
    // Long form when a dependency carries options (condition, restart, required)
    const depsWithOptions = dependsOnWithOptions(node.id, nodes, edges);
    if (depsWithOptions) {
      svc.depends_on = depsWithOptions;
    }

    // Networks
    if (node.data.networks.length > 0) {
      svc.networks = [...node.data.networks];
      // Mapping form when a network the service is attached to carries options (aliases, ...)
      const options = node.data.networkOptions ?? {};
      if (node.data.networks.some((name) => options[name] && Object.keys(options[name]).length > 0)) {
        const mapping: Record<string, unknown> = {};
        for (const name of node.data.networks) {
          mapping[name] = options[name] && Object.keys(options[name]).length > 0 ? options[name] : null;
        }
        svc.networks = mapping;
      }
    }

    // Variables without a value are taken from the host environment by Compose
    const passthrough = (node.data.envPassthrough ?? []).filter((key) => key !== '');
    if (passthrough.length > 0) {
      const env: Record<string, unknown> = { ...((svc.environment as Record<string, unknown>) ?? {}) };
      for (const key of passthrough) {
        if (!(key in env)) env[key] = null;
      }
      svc.environment = env;
    }

    // Keys the canvas has no editor for are written back as imported
    for (const [key, value] of Object.entries(extra)) {
      if (!(key in svc)) svc[key] = value;
    }

    services[node.data.serviceName] = orderServiceKeys(svc);
  }

  // Build document
  const topLevelExtra = store.topLevelExtra ?? {};
  const doc: Record<string, unknown> = {};
  for (const key of ['version', 'name']) {
    if (key in topLevelExtra) doc[key] = topLevelExtra[key];
  }
  doc.services = services;

  // Top-level networks
  if (networks.length > 0) {
    const nets: Record<string, unknown> = {};
    for (const net of networks) {
      nets[net.name] = withExtra(net.driver, net.extra);
    }
    doc.networks = nets;
  }

  // Top-level named volumes (from volume mappings + explicit named volumes)
  const allNamedVols = new Set<string>();

  // Detect named volumes from service volume mappings
  for (const node of nodes) {
    for (const vol of node.data.volumes) {
      if (vol.source && !isHostPath(vol.source)) {
        allNamedVols.add(vol.source);
      }
    }
  }

  // Add explicitly registered named volumes
  for (const nv of namedVolumes) {
    allNamedVols.add(nv.name);
  }

  if (allNamedVols.size > 0) {
    const vols: Record<string, unknown> = {};
    for (const name of [...allNamedVols].sort()) {
      const explicit = namedVolumes.find((v) => v.name === name);
      vols[name] = withExtra(explicit?.driver ?? 'local', explicit?.extra);
    }
    doc.volumes = vols;
  }

  // Remaining top-level keys (secrets, configs, x-...) go after the modelled sections
  for (const [key, value] of Object.entries(topLevelExtra)) {
    if (!(key in doc)) doc[key] = value;
  }

  const yaml = stringify(doc, { lineWidth: 0, nullStr: '' });
  return `# Generated with VCompose — https://vcompose.aydar.tr\n${yaml}`;
}

const SERVICE_KEY_ORDER = ['image', 'build', 'ports', 'volumes', 'environment', 'healthcheck', 'depends_on', 'networks'];

/** Keeps service keys in one fixed order, whatever order they were filled in. */
function orderServiceKeys(svc: Record<string, unknown>): Record<string, unknown> {
  const ordered: Record<string, unknown> = {};
  for (const key of SERVICE_KEY_ORDER) {
    if (key in svc) ordered[key] = svc[key];
  }
  for (const key of Object.keys(svc)) {
    if (!(key in ordered)) ordered[key] = svc[key];
  }
  return ordered;
}

/** Body of a top-level network or volume: the driver plus any keys kept from an import. */
function withExtra(driver: string, extra: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!extra || Object.keys(extra).length === 0) return { driver };
  // Compose rejects "external" together with a driver, and an external resource has none of its own here
  if (extra.external) return { ...extra };
  return { driver, ...extra };
}

/**
 * depends_on in its long form, or null when no dependency of this service carries options.
 * Dependencies without options get the Compose default condition.
 */
function dependsOnWithOptions(
  nodeId: string,
  nodes: BuildYamlInput['nodes'],
  edges: BuildYamlInput['edges'],
): Record<string, unknown> | null {
  const incoming = edges.filter((e) => e.target === nodeId);
  if (!incoming.some((e) => e.data?.dependsOn && Object.keys(e.data.dependsOn).length > 0)) return null;
  const result: Record<string, unknown> = {};
  for (const edge of incoming) {
    const name = nodes.find((n) => n.id === edge.source)?.data.serviceName;
    if (!name) continue;
    const options = edge.data?.dependsOn;
    result[name] = options && Object.keys(options).length > 0 ? options : { condition: 'service_started' };
  }
  return Object.keys(result).length > 0 ? result : null;
}
