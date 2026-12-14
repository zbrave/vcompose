/**
 * Helpers for editing a service's environment variables as an ordered list of rows.
 *
 * The store keeps `environment` as a `Record<string, string>`. Using the variable
 * name as the identity of a row while it is being typed scrambles rows and lets a
 * half-typed name overwrite another variable, so the config panel edits rows and
 * derives the record from them.
 */
export interface EnvRow {
  key: string;
  value: string;
}

export function environmentToRows(environment: Record<string, string>): EnvRow[] {
  return Object.entries(environment).map(([key, value]) => ({ key, value }));
}

/**
 * Builds the environment record from rows, keeping row order.
 * Rows with an empty name are skipped. When two rows share a name the first one
 * wins, so a name that is still being typed never replaces an existing variable.
 */
export function rowsToEnvironment(rows: EnvRow[]): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (key === '' || key in environment) continue;
    environment[key] = row.value;
  }
  return environment;
}

/** Indexes of rows whose name repeats an earlier row (these rows are not exported). */
export function duplicateRowIndexes(rows: EnvRow[]): Set<number> {
  const seen = new Set<string>();
  const duplicates = new Set<number>();
  rows.forEach((row, index) => {
    const key = row.key.trim();
    if (key === '') return;
    if (seen.has(key)) duplicates.add(index);
    else seen.add(key);
  });
  return duplicates;
}

/** True when both records hold the same variables with the same values in the same order. */
export function sameEnvironment(a: Record<string, string>, b: Record<string, string>): boolean {
  const entriesA = Object.entries(a);
  const entriesB = Object.entries(b);
  return (
    entriesA.length === entriesB.length &&
    entriesA.every(([key, value], i) => entriesB[i][0] === key && entriesB[i][1] === value)
  );
}
