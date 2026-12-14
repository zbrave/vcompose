import type { ParseResult } from '../store/types';

type WithWarnings = Pick<ParseResult, 'warnings'>;

function lines(result: WithWarnings, kept: boolean): string[] {
  return (result.warnings ?? [])
    .filter((w) => (w.code === 'kept') === kept)
    .map((w) => (w.service ? `${w.service}: ${w.message}` : w.message));
}

/** One readable line per part of an imported file that could not be carried over. */
export function importWarningLines(result: WithWarnings): string[] {
  return lines(result, false);
}

/** One line per part that is carried over unchanged but has no editor on the canvas. */
export function importKeptLines(result: WithWarnings): string[] {
  return lines(result, true);
}

/** Short text for a toast: the first warning and how many more there are. */
export function importWarningSummary(result: WithWarnings): string | null {
  const all = importWarningLines(result);
  if (all.length === 0) return null;
  const more = all.length > 1 ? ` (and ${all.length - 1} more)` : '';
  return `Imported with gaps. ${all[0]}${more}`;
}
