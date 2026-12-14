import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { parseYaml } from '../yaml-parser';
import { buildYaml } from '../yaml-builder';
import { validate } from '../validator';
import { formatPortMapping, formatVolumeMapping, isHostPath } from '../compose-format';
import { importWarningLines, importWarningSummary } from '../import-warnings';

type Doc = {
  services: Record<string, Record<string, unknown>>;
  volumes?: Record<string, unknown>;
};

/** Imports a file and exports it again, the way a user would. */
function roundTrip(yaml: string): Doc {
  const result = parseYaml(yaml);
  expect(result.success, result.errors.join('; ')).toBe(true);
  return parse(buildYaml(result)) as Doc;
}

const service = (body: string) => `services:\n  web:\n    image: nginx\n${body}`;

describe('ports', () => {
  it('keeps the host address of ip:host:container', () => {
    const result = parseYaml(service('    ports:\n      - "127.0.0.1:8080:80"\n'));
    expect(result.nodes[0].data.ports).toEqual([
      { host: '8080', container: '80', hostIp: '127.0.0.1' },
    ]);
    expect(
      roundTrip(service('    ports:\n      - "127.0.0.1:8080:80"\n')).services.web.ports,
    ).toEqual(['127.0.0.1:8080:80']);
  });

  it('keeps an IPv6 host address in brackets', () => {
    const result = parseYaml(service('    ports:\n      - "[::1]:8080:80"\n'));
    expect(result.nodes[0].data.ports).toEqual([
      { host: '8080', container: '80', hostIp: '[::1]' },
    ]);
  });

  it('reads the long syntax', () => {
    const yaml = service(
      '    ports:\n      - target: 80\n        published: 8080\n      - target: 53\n        published: "5353"\n        protocol: udp\n        host_ip: 127.0.0.1\n      - target: 9000\n',
    );
    const result = parseYaml(yaml);
    expect(result.nodes[0].data.ports).toEqual([
      { host: '8080', container: '80' },
      { host: '5353', container: '53', protocol: 'udp', hostIp: '127.0.0.1' },
      { host: '', container: '9000' },
    ]);
    expect(roundTrip(yaml).services.web.ports).toEqual([
      '8080:80',
      '127.0.0.1:5353:53/udp',
      '9000',
    ]);
  });

  it('keeps the protocol', () => {
    expect(roundTrip(service('    ports:\n      - "53:53/udp"\n')).services.web.ports).toEqual([
      '53:53/udp',
    ]);
  });

  it('still reads the plain forms as before', () => {
    const result = parseYaml(
      service('    ports:\n      - "8080:80"\n      - "3000"\n      - 9090\n'),
    );
    expect(result.nodes[0].data.ports).toEqual([
      { host: '8080', container: '80' },
      { host: '3000', container: '3000' },
      { host: '9090', container: '9090' },
    ]);
    expect(result.warnings).toEqual([]);
  });

  it('reports a port it cannot read instead of dropping it silently', () => {
    const result = parseYaml(
      service('    ports:\n      - "[::1:8080:80"\n      - published: 8080\n'),
    );
    expect(result.success).toBe(true);
    expect(result.nodes[0].data.ports).toEqual([]);
    expect(result.warnings).toHaveLength(2);
    expect(result.warnings!.every((w) => w.code === 'not-imported' && w.service === 'web')).toBe(
      true,
    );
  });
});

describe('volumes', () => {
  it('keeps the access mode', () => {
    const yaml = service('    volumes:\n      - ./conf:/etc/nginx:ro\n');
    expect(parseYaml(yaml).nodes[0].data.volumes).toEqual([
      { source: './conf', target: '/etc/nginx', mode: 'ro' },
    ]);
    expect(roundTrip(yaml).services.web.volumes).toEqual(['./conf:/etc/nginx:ro']);
  });

  it('keeps an anonymous volume and does not list it as a named volume', () => {
    const yaml = service('    volumes:\n      - /var/lib/data\n');
    expect(parseYaml(yaml).nodes[0].data.volumes).toEqual([
      { source: '', target: '/var/lib/data' },
    ]);
    const doc = roundTrip(yaml);
    expect(doc.services.web.volumes).toEqual(['/var/lib/data']);
    expect(doc.volumes).toBeUndefined();
  });

  it('does not split a Windows drive letter', () => {
    const yaml = service("    volumes:\n      - 'C:\\data:/data'\n      - 'D:/logs:/logs:ro'\n");
    expect(parseYaml(yaml).nodes[0].data.volumes).toEqual([
      { source: 'C:\\data', target: '/data' },
      { source: 'D:/logs', target: '/logs', mode: 'ro' },
    ]);
    const doc = roundTrip(yaml);
    expect(doc.services.web.volumes).toEqual(['C:\\data:/data', 'D:/logs:/logs:ro']);
    expect(doc.volumes).toBeUndefined();
  });

  it('reads the long syntax with read_only', () => {
    const yaml = service(
      '    volumes:\n      - type: bind\n        source: ./conf\n        target: /etc/nginx\n        read_only: true\n      - type: volume\n        source: data\n        target: /data\n      - type: tmpfs\n        target: /tmp\n',
    );
    const result = parseYaml(yaml);
    expect(result.nodes[0].data.volumes).toEqual([
      { source: './conf', target: '/etc/nginx', mode: 'ro' },
      { source: 'data', target: '/data' },
    ]);
    expect(importWarningLines(result)).toEqual([
      "web: A volume entry of type 'tmpfs' was not imported.",
    ]);
  });

  it('still treats a plain name as a named volume', () => {
    const doc = roundTrip(service('    volumes:\n      - pgdata:/var/lib/postgresql/data\n'));
    expect(doc.volumes).toEqual({ pgdata: { driver: 'local' } });
  });
});

describe('environment', () => {
  it('keeps list entries without a value', () => {
    const yaml = service('    environment:\n      - DEBUG\n      - MODE=production\n');
    const result = parseYaml(yaml);
    expect(result.nodes[0].data.environment).toEqual({ MODE: 'production' });
    expect(result.nodes[0].data.envPassthrough).toEqual(['DEBUG']);

    const exported = buildYaml(result);
    expect(exported).toMatch(/^ {6}DEBUG:$/m);
    expect((parse(exported) as Doc).services.web.environment).toEqual({
      MODE: 'production',
      DEBUG: null,
    });
  });

  it('keeps mapping entries without a value', () => {
    const yaml = service('    environment:\n      DEBUG:\n      EMPTY: ""\n');
    const result = parseYaml(yaml);
    expect(result.nodes[0].data.environment).toEqual({ EMPTY: '' });
    expect(result.nodes[0].data.envPassthrough).toEqual(['DEBUG']);
  });

  it('lets a value set in the editor win over a pass-through entry', () => {
    const result = parseYaml(service('    environment:\n      - DEBUG\n'));
    result.nodes[0].data.environment = { DEBUG: '1' };
    expect((parse(buildYaml(result)) as Doc).services.web.environment).toEqual({ DEBUG: '1' });
  });

  it('survives a second import of its own export', () => {
    const first = buildYaml(
      parseYaml(service('    environment:\n      - DEBUG\n      - MODE=production\n')),
    );
    const second = buildYaml(parseYaml(first));
    expect(second).toBe(first);
  });

  it('adds no envPassthrough when every variable has a value', () => {
    const result = parseYaml(service('    environment:\n      A: "1"\n'));
    expect(result.nodes[0].data.envPassthrough).toBeUndefined();
  });

  it('keeps environment before depends_on when only pass-through variables exist', () => {
    const yaml =
      'services:\n  db:\n    image: postgres\n  web:\n    image: nginx\n    environment:\n      - DEBUG\n    depends_on:\n      - db\n';
    expect(Object.keys(roundTrip(yaml).services.web)).toEqual([
      'image',
      'environment',
      'depends_on',
    ]);
  });
});

describe('service networks', () => {
  it('reads the mapping form', () => {
    const yaml =
      service('    networks:\n      backend:\n      frontend: {}\n') +
      'networks:\n  backend:\n  frontend:\n';
    const result = parseYaml(yaml);
    expect(result.nodes[0].data.networks).toEqual(['backend', 'frontend']);
    expect(result.warnings).toEqual([]);
  });

  it('attaches the service and keeps the options of each network', () => {
    const yaml = service(
      '    networks:\n      backend:\n        aliases:\n          - db\n      frontend:\n',
    );
    const result = parseYaml(yaml);
    expect(result.nodes[0].data.networks).toEqual(['backend', 'frontend']);
    expect(result.nodes[0].data.networkOptions).toEqual({ backend: { aliases: ['db'] } });
    expect(importWarningLines(result)).toEqual([]);
    expect(roundTrip(yaml).services.web.networks).toEqual({
      backend: { aliases: ['db'] },
      frontend: null,
    });
  });
});

describe('depends_on', () => {
  it('reports a dependency on a service that is not in the file', () => {
    const result = parseYaml(service('    depends_on:\n      - cache\n'));
    expect(result.success).toBe(true);
    expect(result.edges).toEqual([]);
    expect(result.warnings).toEqual([
      {
        code: 'unknown-dependency',
        service: 'web',
        message:
          "depends_on references 'cache', which is not a service in this file. The dependency was not imported.",
      },
    ]);
  });

  it('reports it for the mapping form too', () => {
    const result = parseYaml(
      service('    depends_on:\n      cache:\n        condition: service_started\n'),
    );
    expect(result.warnings!.map((w) => w.code)).toEqual(['unknown-dependency']);
  });
});

describe('malformed input', () => {
  it('imports a service with an empty body instead of throwing', () => {
    const result = parseYaml('services:\n  web:\n');
    expect(result.success).toBe(true);
    expect(result.nodes).toHaveLength(1);
    expect(result.nodes[0].data).toMatchObject({
      serviceName: 'web',
      image: '',
      ports: [],
      volumes: [],
    });
    // The validator already tells the user that the image is missing
    expect(validate(result).some((i) => i.field === 'image')).toBe(true);
  });

  it('returns an error for a service that is not a mapping', () => {
    for (const yaml of [
      'services:\n  web: nginx\n',
      'services:\n  web:\n    - nginx\n',
      'services:\n  web: 3\n',
    ]) {
      const result = parseYaml(yaml);
      expect(result.success).toBe(false);
      expect(result.errors[0]).toContain("Service 'web'");
    }
  });

  it('returns an error when services is a list', () => {
    const result = parseYaml('services:\n  - web\n');
    expect(result.success).toBe(false);
    expect(result.errors).toEqual(['No services found']);
  });

  it('never throws on odd shapes of the supported keys', () => {
    const odd = [
      service('    ports: 80\n'),
      service('    ports:\n      - [80, 81]\n      - null\n'),
      service('    volumes: /data\n'),
      service('    volumes:\n      - 5\n      - a:b:c:d\n'),
      service('    environment: DEBUG\n'),
      service('    networks: backend\n'),
      service('    depends_on: db\n'),
      service('    healthcheck: yes\n'),
      'services:\n  web:\n    image:\n      - nginx\nnetworks: 5\nvolumes: [a]\n',
    ];
    for (const yaml of odd) {
      expect(() => parseYaml(yaml), yaml).not.toThrow();
      const result = parseYaml(yaml);
      expect(typeof result.success, yaml).toBe('boolean');
      if (result.success) expect(() => buildYaml(result), yaml).not.toThrow();
    }
  });
});

describe('formatting helpers', () => {
  it('formats ports', () => {
    expect(formatPortMapping({ host: '8080', container: '80' })).toBe('8080:80');
    expect(formatPortMapping({ host: '', container: '80', protocol: 'udp' })).toBe('80/udp');
    expect(formatPortMapping({ host: '', container: '80', hostIp: '127.0.0.1' })).toBe(
      '127.0.0.1::80',
    );
    // A row that is still being typed in the editor keeps its old output
    expect(formatPortMapping({ host: '', container: '' })).toBe(':');
  });

  it('formats volumes', () => {
    expect(formatVolumeMapping({ source: 'data', target: '/data' })).toBe('data:/data');
    expect(formatVolumeMapping({ source: '', target: '/data', mode: 'ro' })).toBe('/data');
  });

  it('tells host paths from volume names', () => {
    expect(isHostPath('./conf')).toBe(true);
    expect(isHostPath('/srv/data')).toBe(true);
    expect(isHostPath('~/data')).toBe(true);
    expect(isHostPath('C:\\data')).toBe(true);
    expect(isHostPath('pgdata')).toBe(false);
  });

  it('summarises warnings for a toast', () => {
    expect(importWarningSummary({ warnings: [] })).toBeNull();
    expect(importWarningSummary({})).toBeNull();
    expect(
      importWarningSummary({
        warnings: [
          { code: 'not-imported', service: 'web', message: 'First.' },
          { code: 'not-imported', message: 'Second.' },
        ],
      }),
    ).toBe('Imported with gaps. web: First. (and 1 more)');
  });
});

describe('depends_on in an unsupported form', () => {
  it('is reported', () => {
    const result = parseYaml(service('    depends_on: db\n'));
    expect(result.success).toBe(true);
    expect(importWarningLines(result)).toEqual([
      'web: depends_on is in an unsupported form and was not imported.',
    ]);
  });
});
