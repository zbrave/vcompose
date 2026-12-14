/**
 * Conversion between a Compose `healthcheck.test` value and the single-line text
 * that the app stores and shows in the config panel.
 *
 * Text forms:
 *   `CMD <arg> <arg> ...`   exec form; arguments with spaces are quoted
 *   `CMD-SHELL <command>`   shell form; the command is kept verbatim
 *   `NONE`                  disables the image's own healthcheck
 *   anything else           treated like the Compose string form, i.e. shell form
 */

const NEEDS_QUOTING = /[\s"'\\]/;

function quoteArg(arg: string): string {
  if (arg !== '' && !NEEDS_QUOTING.test(arg)) return arg;
  return `"${arg.replace(/(["\\])/g, '\\$1')}"`;
}

/** Splits a command line into arguments, honouring single quotes, double quotes and backslashes. */
export function splitArgs(input: string): string[] {
  const args: string[] = [];
  let current = '';
  let hasToken = false;
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quote === "'") {
      if (char === "'") quote = null;
      else current += char;
    } else if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === '\\' && (input[i + 1] === '"' || input[i + 1] === '\\'))
        current += input[++i];
      else current += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      hasToken = true;
    } else if (char === '\\' && i + 1 < input.length) {
      current += input[++i];
      hasToken = true;
    } else if (/\s/.test(char)) {
      if (hasToken || current !== '') args.push(current);
      current = '';
      hasToken = false;
    } else {
      current += char;
    }
  }
  if (hasToken || current !== '') args.push(current);
  return args;
}

/** Converts a parsed `healthcheck.test` value (array or string) to the stored text. */
export function healthcheckTestToText(test: unknown): string {
  if (typeof test === 'string') {
    const command = test.trim();
    // Compose runs the string form through the shell
    return command ? `CMD-SHELL ${command}` : '';
  }
  if (!Array.isArray(test) || test.length === 0) return '';

  const [kind, ...rest] = test.map(String);
  if (kind === 'NONE') return 'NONE';
  if (kind === 'CMD-SHELL') return rest.length > 0 ? `CMD-SHELL ${rest.join(' ')}` : '';
  if (kind === 'CMD') return rest.length > 0 ? `CMD ${rest.map(quoteArg).join(' ')}` : '';
  // Not a valid Compose form; keep the arguments as an exec-form command
  return `CMD ${[kind, ...rest].map(quoteArg).join(' ')}`;
}

/** Converts the stored text back to the array form written to the YAML file. */
export function healthcheckTestFromText(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed === 'NONE') return ['NONE'];

  const shell = /^CMD-SHELL(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (shell) return ['CMD-SHELL', (shell[1] ?? '').trim()];

  const exec = /^CMD(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (exec) return ['CMD', ...splitArgs(exec[1] ?? '')];

  return ['CMD-SHELL', trimmed];
}
