import { parse } from 'yaml';
import { generateId } from './generate-id';
import type {
  DependencyEdge,
  NamedVolume,
  NetworkConfig,
  ParseResult,
  ParseWarning,
  PortMapping,
  PresetImageKey,
  ServiceNode,
  ServiceNodeData,
  VolumeMapping,
} from '../store/types';

const PRESET_IMAGE_MAP: Record<string, PresetImageKey> = {
  nginx: 'nginx',
  postgres: 'postgres',
  postgresql: 'postgres',
  redis: 'redis',
  node: 'node',
};

function detectPreset(image: string): PresetImageKey {
  const lower = image.toLowerCase();
  for (const [key, preset] of Object.entries(PRESET_IMAGE_MAP)) {
    if (lower.startsWith(key)) return preset;
  }
  return 'custom';
}

type Warn = (message: string) => void;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parsePortString(raw: string): PortMapping | null {
  let str = raw.trim();
  if (!str) return null;
  let protocol: string | undefined;
  const protocolMatch = str.match(/\/(\w+)$/);
  if (protocolMatch) {
    protocol = protocolMatch[1];
    str = str.slice(0, protocolMatch.index);
  }

  // [ip:][host:]container, where the ip may be an IPv6 address in brackets
  let hostIp: string | undefined;
  if (str.startsWith('[')) {
    const close = str.indexOf(']');
    if (close === -1 || str[close + 1] !== ':') return null;
    hostIp = str.slice(0, close + 1);
    str = str.slice(close + 2);
  }
  const parts = str.split(':');
  if (parts.length > 2) {
    if (hostIp !== undefined) return null;
    hostIp = parts.slice(0, -2).join(':');
    parts.splice(0, parts.length - 2);
  }

  let mapping: PortMapping;
  if (parts.length === 2) {
    mapping = { host: parts[0], container: parts[1] };
  } else if (hostIp !== undefined) {
    // "ip::container" is covered above; "[ip]:container" has no host port
    mapping = { host: '', container: parts[0] };
  } else {
    mapping = { host: parts[0], container: parts[0] };
  }
  if (!mapping.container) return null;
  if (hostIp) mapping.hostIp = hostIp;
  if (protocol) mapping.protocol = protocol;
  return mapping;
}

function parsePorts(ports: unknown, warn: Warn = () => {}): PortMapping[] {
  if (ports === undefined || ports === null) return [];
  if (!Array.isArray(ports)) {
    warn('ports is not a list and was not imported.');
    return [];
  }
  const result: PortMapping[] = [];
  for (const p of ports) {
    if (isRecord(p)) {
      // Long syntax: target, published, protocol, host_ip
      if (p.target === undefined || p.target === null) {
        warn('A port entry without a target was not imported.');
        continue;
      }
      const mapping: PortMapping = {
        host: p.published === undefined || p.published === null ? '' : String(p.published),
        container: String(p.target),
      };
      if (p.host_ip) mapping.hostIp = String(p.host_ip);
      if (p.protocol) mapping.protocol = String(p.protocol);
      result.push(mapping);
      continue;
    }
    if (typeof p !== 'string' && typeof p !== 'number') {
      warn('A port entry in an unsupported form was not imported.');
      continue;
    }
    const mapping = parsePortString(String(p));
    if (mapping) {
      result.push(mapping);
    } else {
      warn(`Port '${String(p)}' was not imported.`);
    }
  }
  return result;
}

/** Splits "source:target:mode" on ':' without breaking Windows drive letters (C:\data). */
function splitVolumeSpec(spec: string): string[] {
  const raw = spec.split(':');
  const parts: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const next = raw[i + 1];
    if (/^[A-Za-z]$/.test(raw[i]) && next !== undefined && /^[\\/]/.test(next)) {
      parts.push(`${raw[i]}:${next}`);
      i++;
    } else {
      parts.push(raw[i]);
    }
  }
  return parts;
}

function parseVolumes(volumes: unknown, warn: Warn = () => {}): VolumeMapping[] {
  if (volumes === undefined || volumes === null) return [];
  if (!Array.isArray(volumes)) {
    warn('volumes is not a list and was not imported.');
    return [];
  }
  const result: VolumeMapping[] = [];
  for (const v of volumes) {
    if (typeof v === 'string') {
      const parts = splitVolumeSpec(v);
      if (parts.length === 1 && parts[0]) {
        // Anonymous volume: only the path inside the container
        result.push({ source: '', target: parts[0] });
      } else if (parts.length === 2 && parts[0] && parts[1]) {
        result.push({ source: parts[0], target: parts[1] });
      } else if (parts.length === 3 && parts[0] && parts[1]) {
        const mapping: VolumeMapping = { source: parts[0], target: parts[1] };
        if (parts[2]) mapping.mode = parts[2];
        result.push(mapping);
      } else {
        warn(`Volume '${v}' was not imported.`);
      }
    } else if (isRecord(v)) {
      // Long syntax: type, source, target, read_only
      const type = v.type === undefined ? undefined : String(v.type);
      if (!v.target || (type !== undefined && type !== 'volume' && type !== 'bind')) {
        warn(`A volume entry${type ? ` of type '${type}'` : ''} was not imported.`);
        continue;
      }
      const mapping: VolumeMapping = {
        source: v.source ? String(v.source) : '',
        target: String(v.target),
      };
      if (v.read_only === true && mapping.source) mapping.mode = 'ro';
      result.push(mapping);
    } else {
      warn('A volume entry in an unsupported form was not imported.');
    }
  }
  return result;
}

function parseEnvironment(env: unknown): Record<string, string> {
  if (!env) return {};
  if (Array.isArray(env)) {
    const result: Record<string, string> = {};
    for (const item of env) {
      const str = String(item);
      const idx = str.indexOf('=');
      if (idx > 0) {
        result[str.slice(0, idx)] = str.slice(idx + 1);
      }
    }
    return result;
  }
  if (typeof env === 'object') {
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(env as Record<string, unknown>)) {
      if (v === null || v === undefined) continue; // pass-through, see parseEnvPassthrough
      result[k] = String(v);
    }
    return result;
  }
  return {};
}

/** Variables listed without a value ("- DEBUG" or "DEBUG:"), taken from the host environment. */
function parseEnvPassthrough(env: unknown): string[] {
  if (Array.isArray(env)) {
    return env
      .map((item) => String(item).trim())
      .filter((item) => item !== '' && !item.includes('='));
  }
  if (isRecord(env)) {
    return Object.entries(env)
      .filter(([, v]) => v === null || v === undefined)
      .map(([k]) => k);
  }
  return [];
}

function parseServiceNetworks(networks: unknown, warn: Warn): string[] {
  if (networks === undefined || networks === null) return [];
  if (Array.isArray(networks)) return networks.map(String);
  // Mapping form: network name -> options (aliases, ipv4_address, ...)
  if (isRecord(networks)) return Object.keys(networks);
  warn('networks is in an unsupported form and was not imported.');
  return [];
}

/** Options given per network in the mapping form of a service's `networks`. */
function parseNetworkOptions(networks: unknown): Record<string, Record<string, unknown>> {
  const result: Record<string, Record<string, unknown>> = {};
  if (!isRecord(networks)) return result;
  for (const [name, cfg] of Object.entries(networks)) {
    if (isRecord(cfg) && Object.keys(cfg).length > 0) result[name] = cfg;
  }
  return result;
}

const MODELLED_SERVICE_KEYS = new Set([
  'image',
  'ports',
  'volumes',
  'environment',
  'healthcheck',
  'networks',
  'depends_on',
]);
const MODELLED_TOP_LEVEL_KEYS = new Set(['services', 'networks', 'volumes']);

/** Everything in `source` except the keys the canvas has its own fields for. */
function pickExtra(source: Record<string, unknown>, modelled: Set<string>): Record<string, unknown> {
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (!modelled.has(key)) extra[key] = value;
  }
  return extra;
}

function listKeys(keys: string[]): string {
  if (keys.length <= 1) return keys.join('');
  return `${keys.slice(0, -1).join(', ')} and ${keys[keys.length - 1]}`;
}

function keptMessage(keys: string[]): string {
  const verb = keys.length === 1 ? 'is' : 'are';
  return `${listKeys(keys)} ${verb} kept as written but cannot be edited on the canvas.`;
}

function parseHealthcheck(hc: unknown): ServiceNodeData['healthcheck'] {
  if (!hc || typeof hc !== 'object') return undefined;
  const obj = hc as Record<string, unknown>;
  let test = '';
  if (Array.isArray(obj.test)) {
    test = obj.test.join(' ');
  } else if (typeof obj.test === 'string') {
    test = obj.test;
  }
  if (!test) return undefined;
  return {
    test,
    interval: String(obj.interval ?? '30s'),
    timeout: String(obj.timeout ?? '10s'),
    retries: Number(obj.retries ?? 3),
  };
}

export function parseYaml(yamlString: string): ParseResult {
  const empty: ParseResult = {
    success: false,
    nodes: [],
    edges: [],
    networks: [],
    namedVolumes: [],
    errors: [],
  };

  let doc: Record<string, unknown>;
  try {
    // merge: true resolves "<<: *anchor" so shared blocks land on the service itself
    doc = parse(yamlString, { merge: true }) as Record<string, unknown>;
  } catch (e) {
    return { ...empty, errors: [`Invalid YAML syntax: ${(e as Error).message}`] };
  }

  if (!doc || typeof doc !== 'object') {
    return { ...empty, errors: ['Invalid YAML: not an object'] };
  }

  try {
    return buildResult(doc, empty);
  } catch (e) {
    // Unexpected shapes must end up as an error message, never as an exception.
    return { ...empty, errors: [`Could not read this file: ${(e as Error).message}`] };
  }
}

function buildResult(doc: Record<string, unknown>, empty: ParseResult): ParseResult {
  const rawServices = doc.services;
  if (!isRecord(rawServices)) {
    return { ...empty, errors: ['No services found'] };
  }

  const warnings: ParseWarning[] = [];
  const services: Record<string, Record<string, unknown>> = {};
  for (const [name, body] of Object.entries(rawServices)) {
    if (body === null || body === undefined) {
      // "web:" with nothing under it
      services[name] = {};
    } else if (isRecord(body)) {
      services[name] = body;
    } else {
      return { ...empty, errors: [`Service '${name}' must be a mapping of settings.`] };
    }
  }

  const serviceNames = Object.keys(services);
  const nodes: ServiceNode[] = [];
  const edges: DependencyEdge[] = [];
  const nameToId = new Map<string, string>();

  // Create nodes
  for (let i = 0; i < serviceNames.length; i++) {
    const name = serviceNames[i];
    const svc = services[name];
    const id = generateId();
    nameToId.set(name, id);

    const col = i % 3;
    const row = Math.floor(i / 3);

    const warn: Warn = (message) => warnings.push({ code: 'not-imported', service: name, message });
    const image = String(svc.image ?? '');
    const data: ServiceNodeData = {
      serviceName: name,
      image,
      preset: detectPreset(image),
      ports: parsePorts(svc.ports, warn),
      volumes: parseVolumes(svc.volumes, warn),
      environment: parseEnvironment(svc.environment),
      healthcheck: parseHealthcheck(svc.healthcheck),
      networks: parseServiceNetworks(svc.networks, warn),
    };
    const envPassthrough = parseEnvPassthrough(svc.environment);
    if (envPassthrough.length > 0) data.envPassthrough = envPassthrough;

    // Keys the canvas has no editor for travel along untouched
    const kept: string[] = [];
    const extra = pickExtra(svc, MODELLED_SERVICE_KEYS);
    if (Object.keys(extra).length > 0) {
      data.extra = extra;
      kept.push(...Object.keys(extra));
    }
    const networkOptions = parseNetworkOptions(svc.networks);
    if (Object.keys(networkOptions).length > 0) {
      data.networkOptions = networkOptions;
      kept.push('network options');
    }
    if (
      isRecord(svc.depends_on) &&
      Object.entries(svc.depends_on).some(
        ([dep, options]) => dep in services && isRecord(options) && Object.keys(options).length > 0,
      )
    ) {
      kept.push('depends_on conditions');
    }
    if (kept.length > 0) {
      warnings.push({ code: 'kept', service: name, message: keptMessage(kept) });
    }

    nodes.push({
      id,
      type: 'serviceNode',
      position: { x: 50 + col * 250, y: 50 + row * 150 },
      data,
    });
  }

  // Create edges from depends_on
  for (const name of serviceNames) {
    const svc = services[name];
    const targetId = nameToId.get(name)!;
    let deps: string[] = [];

    if (Array.isArray(svc.depends_on)) {
      deps = svc.depends_on.map(String);
    } else if (svc.depends_on && typeof svc.depends_on === 'object') {
      deps = Object.keys(svc.depends_on as object);
    } else if (svc.depends_on !== undefined && svc.depends_on !== null) {
      warnings.push({
        code: 'not-imported',
        service: name,
        message: 'depends_on is in an unsupported form and was not imported.',
      });
    }

    for (const dep of deps) {
      const sourceId = nameToId.get(dep);
      if (sourceId) {
        const edge: DependencyEdge = {
          id: generateId(),
          source: sourceId,
          target: targetId,
          type: 'dependencyEdge',
        };
        const options = isRecord(svc.depends_on) ? svc.depends_on[dep] : undefined;
        if (isRecord(options) && Object.keys(options).length > 0) {
          edge.data = { dependsOn: options };
        }
        edges.push(edge);
      } else {
        warnings.push({
          code: 'unknown-dependency',
          service: name,
          message: `depends_on references '${dep}', which is not a service in this file. The dependency was not imported.`,
        });
      }
    }
  }

  // Parse top-level networks
  const networks: NetworkConfig[] = [];
  const docNetworks = doc.networks as Record<string, Record<string, unknown>> | undefined;
  if (docNetworks && typeof docNetworks === 'object') {
    for (const [name, cfg] of Object.entries(docNetworks)) {
      const driver = (cfg?.driver as string) ?? 'bridge';
      const network: NetworkConfig = {
        name,
        driver: driver as NetworkConfig['driver'],
      };
      const extra = isRecord(cfg) ? pickExtra(cfg, new Set(['driver'])) : {};
      if (Object.keys(extra).length > 0) {
        network.extra = extra;
        warnings.push({ code: 'kept', message: `Network '${name}': ${keptMessage(Object.keys(extra))}` });
      }
      networks.push(network);
    }
  }

  // Parse top-level volumes
  const namedVolumes: NamedVolume[] = [];
  const docVolumes = doc.volumes as Record<string, Record<string, unknown>> | undefined;
  if (docVolumes && typeof docVolumes === 'object') {
    for (const [name, cfg] of Object.entries(docVolumes)) {
      const volume: NamedVolume = {
        name,
        driver: (cfg?.driver as string) ?? 'local',
      };
      const extra = isRecord(cfg) ? pickExtra(cfg, new Set(['driver'])) : {};
      if (Object.keys(extra).length > 0) {
        volume.extra = extra;
        warnings.push({ code: 'kept', message: `Volume '${name}': ${keptMessage(Object.keys(extra))}` });
      }
      namedVolumes.push(volume);
    }
  }

  // Top-level keys such as name, secrets, configs and x-* extensions
  const topLevelExtra = pickExtra(doc, MODELLED_TOP_LEVEL_KEYS);
  // "version" is obsolete and says nothing about the stack, so it needs no notice
  const noteworthy = Object.keys(topLevelExtra).filter((key) => key !== 'version');
  if (noteworthy.length > 0) {
    warnings.push({ code: 'kept', message: `Top level: ${keptMessage(noteworthy)}` });
  }

  return {
    success: true,
    nodes,
    edges,
    networks,
    namedVolumes,
    errors: [],
    warnings,
    ...(Object.keys(topLevelExtra).length > 0 && { topLevelExtra }),
  };
}
