import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { parseYaml } from '../yaml-parser';
import { buildYaml } from '../yaml-builder';
import { healthcheckTestFromText, healthcheckTestToText, splitArgs } from '../healthcheck-test';

/** Imports a compose file and exports it again, returning the exported healthcheck of `svc`. */
function roundTrip(healthcheckYaml: string): Record<string, unknown> {
  const input = `
services:
  svc:
    image: postgres:16-alpine
    healthcheck:
${healthcheckYaml
  .trim()
  .split('\n')
  .map((line) => `      ${line}`)
  .join('\n')}
`;
  const result = parseYaml(input);
  expect(result.success).toBe(true);
  const output = parse(buildYaml(result)) as {
    services: { svc: { healthcheck: Record<string, unknown> } };
  };
  return output.services.svc.healthcheck;
}

describe('healthcheck round trip (import → export)', () => {
  it('keeps CMD-SHELL as shell form', () => {
    const hc = roundTrip(`test: ["CMD-SHELL", "pg_isready -U postgres"]`);
    expect(hc.test).toEqual(['CMD-SHELL', 'pg_isready -U postgres']);
  });

  it('keeps the string form as a shell command', () => {
    const hc = roundTrip(`test: curl -f http://localhost || exit 1`);
    expect(hc.test).toEqual(['CMD-SHELL', 'curl -f http://localhost || exit 1']);
  });

  it('does not re-split exec-form arguments that contain spaces', () => {
    const hc = roundTrip(`test: ["CMD", "sh", "-c", "wget -q -O- http://localhost/health"]`);
    expect(hc.test).toEqual(['CMD', 'sh', '-c', 'wget -q -O- http://localhost/health']);
  });

  it('keeps exec-form arguments with quotes and backslashes', () => {
    const hc = roundTrip(`test: ["CMD", "mysqladmin", "ping", "--password=a \\"b\\" c\\\\d", ""]`);
    expect(hc.test).toEqual(['CMD', 'mysqladmin', 'ping', '--password=a "b" c\\d', '']);
  });

  it('keeps the plain exec form unchanged', () => {
    const hc = roundTrip(`
test: ["CMD", "curl", "-f", "http://localhost"]
interval: 15s
timeout: 5s
retries: 5
`);
    expect(hc).toEqual({
      test: ['CMD', 'curl', '-f', 'http://localhost'],
      interval: '15s',
      timeout: '5s',
      retries: 5,
    });
  });

  it('keeps NONE as NONE', () => {
    expect(roundTrip(`test: ["NONE"]`)).toEqual({ test: ['NONE'] });
  });

  it('treats disable: true as NONE', () => {
    expect(roundTrip(`disable: true`)).toEqual({ test: ['NONE'] });
  });

  it('carries start_period through', () => {
    const hc = roundTrip(`
test: ["CMD-SHELL", "pg_isready"]
start_period: 40s
`);
    expect(hc.start_period).toBe('40s');
  });

  it('omits start_period when the input has none', () => {
    const hc = roundTrip(`test: ["CMD-SHELL", "pg_isready"]`);
    expect(hc).not.toHaveProperty('start_period');
  });
});

describe('healthcheck test text', () => {
  it('stores the form in the text shown in the config panel', () => {
    expect(healthcheckTestToText(['CMD-SHELL', 'pg_isready -U postgres'])).toBe(
      'CMD-SHELL pg_isready -U postgres',
    );
    expect(healthcheckTestToText('redis-cli ping')).toBe('CMD-SHELL redis-cli ping');
    expect(healthcheckTestToText(['CMD', 'sh', '-c', 'exit 0'])).toBe('CMD sh -c "exit 0"');
    expect(healthcheckTestToText(['NONE'])).toBe('NONE');
    expect(healthcheckTestToText(undefined)).toBe('');
    expect(healthcheckTestToText([])).toBe('');
  });

  it('builds the array form from text typed in the panel', () => {
    expect(healthcheckTestFromText('CMD curl -f http://localhost')).toEqual([
      'CMD',
      'curl',
      '-f',
      'http://localhost',
    ]);
    expect(healthcheckTestFromText("CMD sh -c 'exit 0'")).toEqual(['CMD', 'sh', '-c', 'exit 0']);
    expect(healthcheckTestFromText('CMD-SHELL curl -f http://localhost || exit 1')).toEqual([
      'CMD-SHELL',
      'curl -f http://localhost || exit 1',
    ]);
    expect(healthcheckTestFromText('NONE')).toEqual(['NONE']);
  });

  it('treats text without a CMD prefix as a shell command, like the Compose string form', () => {
    expect(healthcheckTestFromText('pg_isready -U postgres')).toEqual([
      'CMD-SHELL',
      'pg_isready -U postgres',
    ]);
    // "CMDLINE" is a command name, not the CMD keyword
    expect(healthcheckTestFromText('CMDLINE --check')).toEqual(['CMD-SHELL', 'CMDLINE --check']);
  });

  it('splitArgs honours quotes and escapes', () => {
    expect(splitArgs(`a "b c" 'd e' f\\ g ""`)).toEqual(['a', 'b c', 'd e', 'f g', '']);
    expect(splitArgs('   ')).toEqual([]);
  });
});
