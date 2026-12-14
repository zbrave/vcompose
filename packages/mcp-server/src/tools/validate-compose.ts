import { parseYaml } from '../../../../src/lib/yaml-parser';
import { validate } from '../../../../src/lib/validator';

export interface ValidateComposeInput {
  yaml: string;
}

export interface ValidateComposeOutput {
  valid: boolean;
  issues: Array<{ severity: string; message: string; field?: string }>;
  services: string[];
}

export async function handleValidateCompose(
  input: ValidateComposeInput,
): Promise<ValidateComposeOutput> {
  const { yaml } = input;
  const parseResult = parseYaml(yaml);

  if (!parseResult.success) {
    return {
      valid: false,
      issues: parseResult.errors.map((e) => ({ severity: 'error', message: e })),
      services: [],
    };
  }

  const validationIssues = validate({
    nodes: parseResult.nodes,
    edges: parseResult.edges,
  });

  // What the parser could not carry over. A depends_on that names a missing
  // service makes the file invalid for Compose; the rest is only a notice.
  const parseIssues = (parseResult.warnings ?? [])
    .filter((w) => w.code !== 'kept')
    .map((w) => ({
    severity: w.code === 'unknown-dependency' ? 'error' : 'warning',
    message: w.service ? `${w.service}: ${w.message}` : w.message,
    ...(w.code === 'unknown-dependency' && { field: 'depends_on' }),
  }));

  const issues = [
    ...validationIssues.map((i) => ({
      severity: i.severity as string,
      message: i.message,
      ...(i.field && { field: i.field }),
    })),
    ...parseIssues,
  ];
  const hasErrors = issues.some((i) => i.severity === 'error');
  const services = parseResult.nodes.map((n) => n.data.serviceName);

  return {
    valid: !hasErrors,
    issues,
    services,
  };
}
