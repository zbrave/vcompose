import type { AppStore, ValidationIssue } from '../store/types';
import { MAX_CANVAS_SERVICES, CANVAS_WARN_THRESHOLD } from '../store/types';

type ValidateInput = Pick<AppStore, 'nodes' | 'edges'>;

export function validate(store: ValidateInput): ValidationIssue[] {
  const { nodes, edges } = store;
  const issues: ValidationIssue[] = [];

  // Rule 5: No services
  if (nodes.length === 0) {
    issues.push({
      severity: 'warning',
      message: 'No services defined yet.',
    });
    return issues;
  }

  // Rule 6: Canvas service limit
  if (nodes.length >= MAX_CANVAS_SERVICES) {
    issues.push({
      severity: 'error',
      message: `Canvas limit reached (${MAX_CANVAS_SERVICES} services). Remove services before adding new ones.`,
    });
  } else if (nodes.length >= CANVAS_WARN_THRESHOLD) {
    issues.push({
      severity: 'warning',
      message: `${nodes.length}/${MAX_CANVAS_SERVICES} services on canvas. Performance may degrade.`,
    });
  }

  // Rule 1: service_name uniqueness
  const nameCount = new Map<string, string[]>();
  for (const node of nodes) {
    const name = node.data.serviceName;
    if (!nameCount.has(name)) {
      nameCount.set(name, []);
    }
    nameCount.get(name)!.push(node.id);
  }
  for (const [name, ids] of nameCount) {
    if (ids.length > 1) {
      for (const id of ids) {
        issues.push({
          severity: 'error',
          nodeId: id,
          field: 'serviceName',
          message: `Service name '${name}' is already used by another service.`,
        });
      }
    }
  }

  // Rule 2: depends_on reference validity
  for (const edge of edges) {
    const sourceExists = nodes.some((n) => n.id === edge.source);
    if (!sourceExists) {
      issues.push({
        severity: 'error',
        nodeId: edge.target,
        message: 'depends_on references a service that does not exist.',
      });
    }
  }

  // Rule 7: depends_on cycles (Compose refuses to start such a project)
  for (const cycle of findDependencyCycles(nodes, edges)) {
    const names = cycle.map((id) => nodes.find((n) => n.id === id)?.data.serviceName ?? id);
    const chain = [...names, names[0]].join(' -> ');
    issues.push({
      severity: 'error',
      nodeId: cycle[0],
      field: 'depends_on',
      message: `Circular depends_on: ${chain}. Remove one of these dependencies.`,
    });
  }

  // Per-node rules
  for (const node of nodes) {
    // Rule 4: Empty image
    if (!node.data.image) {
      issues.push({
        severity: 'warning',
        nodeId: node.id,
        field: 'image',
        message: `Image is not defined for service '${node.data.serviceName}'.`,
      });
    }

    // Rule 3: Port format
    for (const port of node.data.ports) {
      if (port.host && isNaN(Number(port.host))) {
        issues.push({
          severity: 'warning',
          nodeId: node.id,
          field: 'ports',
          message: `Port '${port.host}' is not a valid number.`,
        });
      }
      if (port.container && isNaN(Number(port.container))) {
        issues.push({
          severity: 'warning',
          nodeId: node.id,
          field: 'ports',
          message: `Port '${port.container}' is not a valid number.`,
        });
      }
    }
  }

  return issues;
}

/**
 * Finds services that depend on each other in a loop.
 * An edge means "target depends on source". Returns one entry for every service
 * that is part of a loop: the shortest loop through that service, starting with it,
 * in dependency order (each service depends on the next one, the last on the first).
 */
export function findDependencyCycles(
  nodes: ValidateInput['nodes'],
  edges: ValidateInput['edges'],
): string[][] {
  const ids = new Set(nodes.map((n) => n.id));
  // dependent -> its dependencies
  const dependsOn = new Map<string, string[]>();
  for (const edge of edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) continue;
    const list = dependsOn.get(edge.target) ?? [];
    if (!list.includes(edge.source)) list.push(edge.source);
    dependsOn.set(edge.target, list);
  }

  // Tarjan's strongly connected components, iterative to stay safe on deep chains.
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const components: string[][] = [];

  for (const start of ids) {
    if (index.has(start)) continue;
    const work: Array<{ id: string; next: number }> = [{ id: start, next: 0 }];
    index.set(start, counter);
    low.set(start, counter);
    counter++;
    stack.push(start);
    onStack.add(start);

    while (work.length > 0) {
      const frame = work[work.length - 1];
      const deps = dependsOn.get(frame.id) ?? [];
      if (frame.next < deps.length) {
        const dep = deps[frame.next++];
        if (!index.has(dep)) {
          index.set(dep, counter);
          low.set(dep, counter);
          counter++;
          stack.push(dep);
          onStack.add(dep);
          work.push({ id: dep, next: 0 });
        } else if (onStack.has(dep)) {
          low.set(frame.id, Math.min(low.get(frame.id)!, index.get(dep)!));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) {
        low.set(parent.id, Math.min(low.get(parent.id)!, low.get(frame.id)!));
      }
      if (low.get(frame.id) === index.get(frame.id)) {
        const component: string[] = [];
        let member: string;
        do {
          member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.id);
        components.push(component);
      }
    }
  }

  const cycles: string[][] = [];
  for (const component of components) {
    const selfLoop = component.length === 1 && (dependsOn.get(component[0]) ?? []).includes(component[0]);
    if (component.length < 2 && !selfLoop) continue;
    const members = new Set(component);
    for (const id of [...component].sort()) {
      cycles.push(shortestCycleThrough(id, members, dependsOn));
    }
  }
  return cycles;
}

/** Shortest loop that starts at `start` and stays inside one loop group. */
function shortestCycleThrough(
  start: string,
  members: Set<string>,
  dependsOn: Map<string, string[]>,
): string[] {
  const previous = new Map<string, string>();
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const dep of dependsOn.get(current) ?? []) {
      if (!members.has(dep)) continue;
      if (dep === start) {
        const path: string[] = [];
        for (let at: string | undefined = current; at !== undefined && at !== start; at = previous.get(at)) {
          path.unshift(at);
        }
        return [start, ...path];
      }
      if (!previous.has(dep)) {
        previous.set(dep, current);
        queue.push(dep);
      }
    }
  }
  return [start];
}
