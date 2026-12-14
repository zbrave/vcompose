import { SERVICE_REGISTRY } from '../data/service-registry';
import type { ServiceCategory } from '../data/types';
import type { ServiceNodeData } from '../store/types';

/**
 * The recommendation graph only says "these two services go well together".
 * This module decides which of the two is the dependency, so that every place
 * that turns a recommendation into a depends_on edge agrees on the direction.
 *
 * Services are ranked in tiers. The service in the lower tier is the dependency,
 * the one in the higher tier gets `depends_on`. Two services in the same tier
 * (postgres and redis, for example) do not depend on each other.
 */

// Graph and user-facing names that differ from the service registry key.
const KEY_ALIASES: Record<string, string> = {
  mongo: 'mongodb',
};

// Admin UIs and helpers that only make sense next to the service they work with.
const COMPANION_KEYS = new Set([
  'pgadmin',
  'adminer',
  'mongo-express',
  'redis-commander',
  'kibana',
  'logstash',
  'certbot',
]);

// Data stores filed under another registry category.
const DATA_STORE_KEYS = new Set(['elasticsearch']);

const DATA_TIER = 0;
const APP_TIER = 1;
const PROXY_TIER = 2;
const COMPANION_TIER = 3;

const CATEGORY_TIER: Partial<Record<ServiceCategory, number>> = {
  database: DATA_TIER,
  cache: DATA_TIER,
  messaging: DATA_TIER,
  storage: DATA_TIER,
  runtime: APP_TIER,
  'web-server': PROXY_TIER,
};

function imageBaseName(image: string): string {
  return (image.split(':')[0].split('/').pop() ?? '').toLowerCase();
}

/** Tier of a service key (registry key, preset key or graph key). Null when unknown. */
export function dependencyTier(key: string): number | null {
  const normalized = key.toLowerCase();
  const registryKey = KEY_ALIASES[normalized] ?? normalized;
  if (COMPANION_KEYS.has(registryKey)) return COMPANION_TIER;
  if (DATA_STORE_KEYS.has(registryKey)) return DATA_TIER;
  const entry = SERVICE_REGISTRY.find((s) => s.key === registryKey);
  if (!entry) return null;
  return CATEGORY_TIER[entry.category] ?? null;
}

/** Tier of a service on the canvas, from its preset or, failing that, its image. */
export function dependencyTierOfService(
  data: Pick<ServiceNodeData, 'preset' | 'image'>,
): number | null {
  if (data.preset !== 'custom') return dependencyTier(data.preset);
  if (!data.image) return null;
  const base = imageBaseName(data.image);
  const byKey = dependencyTier(base);
  if (byKey !== null) return byKey;
  const entry = SERVICE_REGISTRY.find((s) => imageBaseName(s.image) === base);
  return entry ? dependencyTier(entry.key) : null;
}

export type DependencyDirection = 'first-depends-on-second' | 'second-depends-on-first' | 'none';

/** Direction between two tiers. 'none' when either is unknown or both are equal. */
export function directionBetweenTiers(
  first: number | null,
  second: number | null,
): DependencyDirection {
  if (first === null || second === null || first === second) return 'none';
  return first > second ? 'first-depends-on-second' : 'second-depends-on-first';
}

/** Direction between two service keys, e.g. ('node', 'postgres') -> 'first-depends-on-second'. */
export function dependencyDirection(firstKey: string, secondKey: string): DependencyDirection {
  return directionBetweenTiers(dependencyTier(firstKey), dependencyTier(secondKey));
}
