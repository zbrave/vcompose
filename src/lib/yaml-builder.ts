import { formatPortMapping, formatVolumeMapping, isHostPath } from './compose-format';
import { stringify } from 'yaml';
import type { AppStore } from '../store/types';

type BuildYamlInput = Pick<AppStore, 'nodes' | 'edges' | 'networks' | 'namedVolumes'>;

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
    svc.image = node.data.image || '';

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

    // Networks
    if (node.data.networks.length > 0) {
      svc.networks = [...node.data.networks];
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

    services[node.data.serviceName] = orderServiceKeys(svc);
  }

  // Build document
  const doc: Record<string, unknown> = {
    services,
  };

  // Top-level networks
  if (networks.length > 0) {
    const nets: Record<string, unknown> = {};
    for (const net of networks) {
      nets[net.name] = { driver: net.driver };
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
      vols[name] = { driver: explicit?.driver ?? 'local' };
    }
    doc.volumes = vols;
  }

  const yaml = stringify(doc, { lineWidth: 0, nullStr: '' });
  return `# Generated with VCompose — https://vcompose.aydar.tr\n${yaml}`;
}

const SERVICE_KEY_ORDER = ['image', 'ports', 'volumes', 'environment', 'healthcheck', 'depends_on', 'networks'];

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
