import { describe, it, expect } from 'vitest';
import { handleParseCompose } from '../src/tools/parse-compose';
import { handleValidateCompose } from '../src/tools/validate-compose';

describe('validate-compose with forms the parser used to drop', () => {
  it('reports depends_on on a service that does not exist as an error', async () => {
    const yaml = 'services:\n  web:\n    image: nginx\n    depends_on:\n      - cache\n';
    const result = await handleValidateCompose({ yaml });
    expect(result.valid).toBe(false);
    expect(result.issues).toContainEqual({
      severity: 'error',
      field: 'depends_on',
      message:
        "web: depends_on references 'cache', which is not a service in this file. The dependency was not imported.",
    });
  });

  it('passes on other gaps as warnings without failing the file', async () => {
    const yaml =
      'services:\n  web:\n    image: nginx\n    volumes:\n      - type: tmpfs\n        target: /tmp\n';
    const result = await handleValidateCompose({ yaml });
    expect(result.valid).toBe(true);
    expect(
      result.issues.some((i) => i.severity === 'warning' && i.message.includes('tmpfs')),
    ).toBe(true);
  });

  it('does not report settings that are kept as issues', async () => {
    const yaml =
      'services:\n  web:\n    image: nginx\n    restart: always\n    networks:\n      backend:\n        aliases: [db]\nnetworks:\n  backend:\n';
    const result = await handleValidateCompose({ yaml });
    expect(result.valid).toBe(true);
    expect(result.issues).toEqual([]);
  });

  it('returns an error instead of throwing for an empty or malformed service', async () => {
    const emptyBody = await handleValidateCompose({ yaml: 'services:\n  web:\n' });
    expect(emptyBody.services).toEqual(['web']);

    const notMapping = await handleValidateCompose({ yaml: 'services:\n  web: nginx\n' });
    expect(notMapping.valid).toBe(false);
    expect(notMapping.issues[0].message).toContain("Service 'web'");
  });
});

describe('parse-compose with forms the parser used to drop', () => {
  it('returns bound, long-syntax and udp ports in short form', async () => {
    const yaml = [
      'services:',
      '  web:',
      '    image: nginx',
      '    ports:',
      '      - "127.0.0.1:8080:80"',
      '      - "53:53/udp"',
      '      - target: 443',
      '        published: 8443',
    ].join('\n');
    const result = await handleParseCompose({ yaml });
    expect(result.success).toBe(true);
    expect(result.services[0].ports).toEqual(['127.0.0.1:8080:80', '53:53/udp', '8443:443']);
    expect(result.warnings).toEqual([]);
  });

  it('lists what it could not carry over', async () => {
    const yaml = 'services:\n  web:\n    image: nginx\n    depends_on:\n      - cache\n';
    const result = await handleParseCompose({ yaml });
    expect(result.success).toBe(true);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toContain("'cache'");
  });
});
