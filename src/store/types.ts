// Canonical type definitions — kept in sync with docs/TYPES.md
import type { DockerHubSearchResult } from '../data/types';

export const MAX_CANVAS_SERVICES = 50;
export const CANVAS_WARN_THRESHOLD = 40;

export interface PortMapping {
  host: string;
  container: string;
  /** Host interface the port is bound to, e.g. 127.0.0.1 */
  hostIp?: string;
  /** Protocol as written in the file (tcp, udp, ...) */
  protocol?: string;
}

export interface VolumeMapping {
  /** Empty for an anonymous volume */
  source: string;
  target: string;
  /** Access mode as written in the file (ro, rw, z, ...) */
  mode?: string;
}

export interface HealthcheckConfig {
  test: string;
  interval: string;
  timeout: string;
  retries: number;
}

export type PresetImageKey = 'nginx' | 'postgres' | 'redis' | 'node' | 'custom';

export interface ServiceNodeData {
  serviceName: string;
  image: string;
  preset: PresetImageKey;
  ports: PortMapping[];
  volumes: VolumeMapping[];
  environment: Record<string, string>;
  /** Variables listed without a value, which Compose takes from the host environment */
  envPassthrough?: string[];
  healthcheck?: HealthcheckConfig;
  networks: string[];
  /** Per-network options from the mapping form of `networks` (aliases, ipv4_address, ...) */
  networkOptions?: Record<string, Record<string, unknown>>;
  /**
   * Service keys the canvas has no editor for (build, command, restart, env_file, ...).
   * Kept exactly as imported and written back on export.
   */
  extra?: Record<string, unknown>;
}

export interface ServiceNode {
  id: string;
  type: 'serviceNode';
  position: { x: number; y: number };
  data: ServiceNodeData;
}

export interface DependencyEdge {
  id: string;
  source: string;
  target: string;
  type: 'dependencyEdge';
  data?: {
    /** Options from the long form of depends_on (condition, restart, required) */
    dependsOn?: Record<string, unknown>;
  };
}

export interface NetworkConfig {
  name: string;
  driver: 'bridge' | 'overlay' | 'host' | 'none';
  /** Keys the canvas has no editor for (external, name, ipam, ...), kept as imported */
  extra?: Record<string, unknown>;
}

export interface NamedVolume {
  name: string;
  driver?: string;
  /** Keys the canvas has no editor for (external, name, driver_opts, ...), kept as imported */
  extra?: Record<string, unknown>;
}

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  severity: ValidationSeverity;
  nodeId?: string;
  field?: string;
  message: string;
}

export interface ParseWarning {
  /**
   * 'not-imported': dropped. 'unknown-dependency': depends_on names a service that is
   * not in the file. 'kept': carried over and exported unchanged, but not editable on the canvas.
   */
  code: 'not-imported' | 'unknown-dependency' | 'kept';
  service?: string;
  message: string;
}

export interface ParseResult {
  success: boolean;
  nodes: ServiceNode[];
  edges: DependencyEdge[];
  networks: NetworkConfig[];
  namedVolumes: NamedVolume[];
  errors: string[];
  /** Parts of a successfully parsed file that could not be carried over */
  warnings?: ParseWarning[];
  /** Top-level keys other than services, networks and volumes (name, secrets, configs, x-...) */
  topLevelExtra?: Record<string, unknown>;
}

export interface AppStore {
  // State
  nodes: ServiceNode[];
  edges: DependencyEdge[];
  networks: NetworkConfig[];
  namedVolumes: NamedVolume[];
  /** Top-level keys of an imported file that the canvas has no editor for, kept for export */
  topLevelExtra?: Record<string, unknown>;
  selectedNodeId: string | null;
  validationIssues: ValidationIssue[];

  // Node actions
  addNode: (preset: PresetImageKey, position: { x: number; y: number }) => void;
  updateNode: (id: string, data: Partial<ServiceNodeData>) => void;
  removeNode: (id: string) => void;
  selectNode: (id: string | null) => void;

  // Edge actions
  addEdge: (edge: DependencyEdge) => void;
  removeEdge: (id: string) => void;

  // Network actions
  addNetwork: (network: NetworkConfig) => void;
  updateNetwork: (oldName: string, network: NetworkConfig) => void;
  removeNetwork: (name: string) => void;

  // Named volume actions
  addNamedVolume: (volume: NamedVolume) => void;
  removeNamedVolume: (name: string) => void;

  // Validation
  setValidationIssues: (issues: ValidationIssue[]) => void;

  // Import
  importCompose: (result: ParseResult) => void;

  // Recommendations
  addRecommendedNode: (key: string, sourceNodeId: string, position: { x: number; y: number }) => void;

  // Stack & Marketplace actions
  addStack: (stackKey: string, dropPosition: { x: number; y: number }) => void;
  addServiceFromRegistry: (serviceKey: string, position: { x: number; y: number }) => void;
  addServiceFromHub: (hubResult: DockerHubSearchResult, position: { x: number; y: number }) => void;
}

export const PRESET_DEFAULTS: Record<PresetImageKey, Partial<ServiceNodeData>> = {
  nginx: {
    image: 'nginx:alpine',
    ports: [{ host: '80', container: '80' }],
  },
  postgres: {
    image: 'postgres:16-alpine',
    ports: [{ host: '5432', container: '5432' }],
    environment: {
      POSTGRES_USER: 'user',
      POSTGRES_PASSWORD: 'password',
      POSTGRES_DB: 'db',
    },
  },
  redis: {
    image: 'redis:7-alpine',
    ports: [{ host: '6379', container: '6379' }],
  },
  node: {
    image: 'node:20-alpine',
    ports: [{ host: '3000', container: '3000' }],
  },
  custom: {
    image: '',
    ports: [],
  },
};
