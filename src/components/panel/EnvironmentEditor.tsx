import { useState } from 'react';
import {
  duplicateRowIndexes,
  environmentToRows,
  rowsToEnvironment,
  sameEnvironment,
} from '../../lib/env-rows';
import type { EnvRow } from '../../lib/env-rows';

interface EnvironmentEditorProps {
  environment: Record<string, string>;
  onChange: (environment: Record<string, string>) => void;
  labelClassName: string;
}

const fieldCls =
  'w-0 flex-1 rounded border bg-elevated px-2 py-1 text-sm text-text-primary placeholder-text-muted focus:border-accent focus:outline-none font-mono';

/**
 * Environment variable list of the config panel.
 *
 * Rows are kept in local state so that a row keeps its position and focus while
 * its name is typed. The store only receives the derived record: rows without a
 * name are left out and a repeated name never overwrites the earlier variable.
 */
export function EnvironmentEditor({
  environment,
  onChange,
  labelClassName,
}: EnvironmentEditorProps) {
  const [rows, setRows] = useState<EnvRow[]>(() => environmentToRows(environment));
  const [syncedEnvironment, setSyncedEnvironment] = useState(environment);

  // The store changed from outside this editor (undo/redo, import, AI): reload the rows.
  if (environment !== syncedEnvironment) {
    setSyncedEnvironment(environment);
    if (!sameEnvironment(environment, rowsToEnvironment(rows))) {
      setRows(environmentToRows(environment));
    }
  }

  const commit = (nextRows: EnvRow[]) => {
    setRows(nextRows);
    const nextEnvironment = rowsToEnvironment(nextRows);
    if (!sameEnvironment(nextEnvironment, environment)) {
      onChange(nextEnvironment);
    }
  };

  const updateRow = (index: number, patch: Partial<EnvRow>) =>
    commit(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const addRow = () => commit([...rows, { key: '', value: '' }]);
  const removeRow = (index: number) => commit(rows.filter((_, i) => i !== index));

  const duplicates = duplicateRowIndexes(rows);

  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <label className={labelClassName + ' mb-0'}>Environment</label>
        <button
          onClick={addRow}
          className="text-xs text-accent transition-opacity hover:opacity-75"
        >
          + Add
        </button>
      </div>
      {rows.map((row, i) => {
        const isDuplicate = duplicates.has(i);
        return (
          <div key={i} className="mb-1 flex items-center gap-1">
            <input
              value={row.key}
              onChange={(e) => updateRow(i, { key: e.target.value })}
              placeholder="KEY"
              aria-label="Variable name"
              aria-invalid={isDuplicate}
              title={isDuplicate ? 'Another variable already uses this name' : undefined}
              className={`${fieldCls} ${isDuplicate ? 'border-red-400' : 'border-subtle'}`}
            />
            <span className="text-xs text-text-muted">=</span>
            <input
              value={row.value}
              onChange={(e) => updateRow(i, { value: e.target.value })}
              placeholder="value"
              aria-label="Variable value"
              className={`${fieldCls} border-subtle`}
            />
            <button
              onClick={() => removeRow(i)}
              className="text-xs text-text-muted transition-colors hover:text-red-400"
              aria-label="Remove env var"
            >
              ✕
            </button>
          </div>
        );
      })}
    </div>
  );
}
