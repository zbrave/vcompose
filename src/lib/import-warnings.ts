import type { ParseResult } from '../store/types';

/** One readable line per part of an imported file that could not be carried over. */
export function importWarningLines(result: Pick<ParseResult, 'warnings'>): string[] {
  return (result.warnings ?? []).map((w) => (w.service ? `${w.service}: ${w.message}` : w.message));
}

/** Short text for a toast: the first warning and how many more there are. */
export function importWarningSummary(result: Pick<ParseResult, 'warnings'>): string | null {
  const lines = importWarningLines(result);
  if (lines.length === 0) return null;
  const more = lines.length > 1 ? ` (and ${lines.length - 1} more)` : '';
  return `Imported with gaps. ${lines[0]}${more}`;
}
