import { beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { parseYaml } from '../yaml-parser';
import { buildYaml } from '../yaml-builder';
import { validate } from '../validator';
import { importKeptLines, importWarningLines, importWarningSummary } from '../import-warnings';
import { useStore } from '../../store';

/** Imports a file and exports it again, the way a user would. */
function roundTrip(yaml: string): Record<string, unknown> {
  const result = parseYaml(yaml);
  expect(result.success, result.errors.join('; ')).toBe(true);
  return parse(buildYaml(result)) as Record<string, unknown>;
}

// The file from the issue report
const ISSUE_FILE = `
services:
  api:
    build: .
    command: npm run start
    restart: unless-stopped
    env_file: .env
    depends_on:
      db:
        condition: service_healthy
  db:
    image: postgres:16-alpine
    restart: unless-stopped
`;

describe('service keys without an editor', () => {
  it('exports the file from the issue report unchanged', () => {
    expect(roundTrip(ISSUE_FILE)).toEqual(parse(ISSUE_FILE));
  });

  it('writes no empty image for a service that is built from source', () => {
    const exported = buildYaml(parseYaml(ISSUE_FILE));
    expect(exported).not.toContain('image: ""');
    expect(
      (parse(exported) as { services: Record<string, object> }).services.api,
    ).not.toHaveProperty('image');
  });

  it('does not warn about a missing image when the service has a build', () => {
    const result = parseYaml(ISSUE_FILE);
    expect(validate(result).filter((i) => i.field === 'image')).toEqual([]);
  });

  it('still writes an empty image, and warns, when there is neither image nor build', () => {
    const result = parseYaml('services:\n  web:\n    restart: always\n');
    expect(buildYaml(result)).toContain('image: ""');
    expect(validate(result).some((i) => i.field === 'image')).toBe(true);
  });

  it('keeps what the AI prompts ask the model to add', () => {
    const yaml = `
services:
  app:
    image: node:20-alpine
    user: "1000:1000"
    restart: unless-stopped
    env_file:
      - .env
    mem_limit: 512m
    cpus: 0.5
    logging:
      driver: json-file
      options:
        max-size: 10m
        max-file: "3"
    deploy:
      resources:
        limits:
          memory: 512M
`;
    expect(roundTrip(yaml)).toEqual(parse(yaml));
  });

  it('lets a value edited on the canvas win over a kept key of the same name', () => {
    const result = parseYaml('services:\n  web:\n    image: nginx\n    restart: always\n');
    result.nodes[0].data.extra = {
      ...result.nodes[0].data.extra,
      image: 'ignored',
      ports: ['1:1'],
    };
    result.nodes[0].data.ports = [{ host: '8080', container: '80' }];
    const web = (parse(buildYaml(result)) as { services: Record<string, Record<string, unknown>> })
      .services.web;
    expect(web.image).toBe('nginx');
    expect(web.ports).toEqual(['8080:80']);
    expect(web.restart).toBe('always');
  });

  it('resolves YAML merge keys so shared blocks reach each service', () => {
    const yaml = `
x-defaults: &defaults
  restart: unless-stopped
  image: nginx:alpine
services:
  web:
    <<: *defaults
    ports:
      - "80:80"
`;
    const result = parseYaml(yaml);
    expect(result.nodes[0].data.image).toBe('nginx:alpine');
    expect(result.nodes[0].data.extra).toEqual({ restart: 'unless-stopped' });
  });
});

describe('depends_on conditions', () => {
  it('keeps conditions and fills in the default for plain dependencies', () => {
    const yaml = `
services:
  api:
    image: node:20-alpine
    depends_on:
      db:
        condition: service_healthy
        restart: true
      cache: {}
  db:
    image: postgres:16-alpine
  cache:
    image: redis:7-alpine
`;
    const doc = roundTrip(yaml) as { services: Record<string, Record<string, unknown>> };
    expect(doc.services.api.depends_on).toEqual({
      db: { condition: 'service_healthy', restart: true },
      cache: { condition: 'service_started' },
    });
  });

  it('keeps the short list form when no dependency has options', () => {
    const yaml =
      'services:\n  api:\n    image: node\n    depends_on:\n      - db\n  db:\n    image: postgres\n';
    const doc = roundTrip(yaml) as { services: Record<string, Record<string, unknown>> };
    expect(doc.services.api.depends_on).toEqual(['db']);
  });
});

describe('top-level keys', () => {
  it('keeps external networks and volumes external', () => {
    const yaml = `
services:
  web:
    image: nginx
    networks:
      - proxy
    volumes:
      - shared:/data
networks:
  proxy:
    external: true
    name: traefik_proxy
volumes:
  shared:
    external: true
`;
    const doc = roundTrip(yaml) as { networks: unknown; volumes: unknown };
    expect(doc.networks).toEqual({ proxy: { external: true, name: 'traefik_proxy' } });
    expect(doc.volumes).toEqual({ shared: { external: true } });
  });

  it('keeps other network and volume options next to the driver', () => {
    const yaml = `
services:
  web:
    image: nginx
networks:
  backend:
    driver: overlay
    ipam:
      config:
        - subnet: 172.28.0.0/16
volumes:
  data:
    driver_opts:
      type: nfs
`;
    const doc = roundTrip(yaml) as { networks: unknown; volumes: unknown };
    expect(doc.networks).toEqual({
      backend: { driver: 'overlay', ipam: { config: [{ subnet: '172.28.0.0/16' }] } },
    });
    expect(doc.volumes).toEqual({ data: { driver: 'local', driver_opts: { type: 'nfs' } } });
  });

  it('keeps name, secrets and configs, with name ahead of services', () => {
    const yaml = `
name: shop
services:
  db:
    image: postgres:16-alpine
    secrets:
      - db_password
secrets:
  db_password:
    file: ./db_password.txt
configs:
  app_config:
    file: ./config.yml
`;
    const result = parseYaml(yaml);
    expect(result.topLevelExtra).toEqual({
      name: 'shop',
      secrets: { db_password: { file: './db_password.txt' } },
      configs: { app_config: { file: './config.yml' } },
    });
    const exported = buildYaml(result);
    expect(parse(exported)).toEqual(parse(yaml));
    expect(Object.keys(parse(exported) as object)).toEqual([
      'name',
      'services',
      'secrets',
      'configs',
    ]);
  });

  it('adds no top-level keys to a file that has none', () => {
    const result = parseYaml('services:\n  web:\n    image: nginx\n');
    expect(result.topLevelExtra).toBeUndefined();
    expect(Object.keys(parse(buildYaml(result)) as object)).toEqual(['services']);
  });
});

describe('what the user is told', () => {
  it('lists kept settings per service, network and volume, apart from real gaps', () => {
    const result = parseYaml(`
version: "3.8"
name: shop
services:
  api:
    build: .
    restart: always
    depends_on:
      db:
        condition: service_healthy
    volumes:
      - type: tmpfs
        target: /tmp
  db:
    image: postgres
networks:
  proxy:
    external: true
`);
    expect(importKeptLines(result)).toEqual([
      'api: build, restart and depends_on conditions are kept as written but cannot be edited on the canvas.',
      "Network 'proxy': external is kept as written but cannot be edited on the canvas.",
      'Top level: name is kept as written but cannot be edited on the canvas.',
    ]);
    expect(importWarningLines(result)).toEqual([
      "api: A volume entry of type 'tmpfs' was not imported.",
    ]);
    expect(importWarningSummary(result)).toBe(
      "Imported with gaps. api: A volume entry of type 'tmpfs' was not imported.",
    );
  });

  it('says nothing for a file the canvas models completely', () => {
    const result = parseYaml(
      'version: "3"\nservices:\n  web:\n    image: nginx\n    ports:\n      - "80:80"\n',
    );
    expect(result.warnings).toEqual([]);
    expect(result.topLevelExtra).toEqual({ version: '3' });
  });
});

describe('store', () => {
  beforeEach(() => {
    useStore.setState({
      nodes: [],
      edges: [],
      networks: [],
      namedVolumes: [],
      topLevelExtra: {},
      selectedNodeId: null,
      validationIssues: [],
    });
  });

  it('keeps kept settings through an import and a later edit on the canvas', () => {
    const yaml =
      'name: shop\nservices:\n  api:\n    image: node\n    restart: always\n    command: npm start\n';
    useStore.getState().importCompose(parseYaml(yaml));

    const node = useStore.getState().nodes[0];
    useStore.getState().updateNode(node.id, { image: 'node:20-alpine' });

    const doc = parse(buildYaml(useStore.getState())) as {
      name: string;
      services: Record<string, Record<string, unknown>>;
    };
    expect(doc.name).toBe('shop');
    expect(doc.services.api).toEqual({
      image: 'node:20-alpine',
      restart: 'always',
      command: 'npm start',
    });
  });

  it('drops the top-level keys of the previous file on the next import', () => {
    useStore
      .getState()
      .importCompose(parseYaml('name: shop\nservices:\n  api:\n    image: node\n'));
    useStore.getState().importCompose(parseYaml('services:\n  web:\n    image: nginx\n'));
    expect(useStore.getState().topLevelExtra).toEqual({});
    expect(buildYaml(useStore.getState())).not.toContain('name:');
  });
});
