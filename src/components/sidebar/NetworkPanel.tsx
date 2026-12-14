import { useState } from 'react';
import { useStore } from '../../store';
import type { NetworkConfig } from '../../store/types';
import { checkNetworkName } from '../../lib/network-name';

const DRIVERS: NetworkConfig['driver'][] = ['bridge', 'overlay', 'host', 'none'];

interface NetworkNameInputProps {
  name: string;
  existingNames: string[];
  onRename: (newName: string) => void;
}

/**
 * Name field for an existing network. The text is edited locally and only
 * committed on blur / Enter, so typing never renames the network halfway
 * (which used to drop focus on every keystroke and could merge two networks).
 */
function NetworkNameInput({ name, existingNames, onRename }: NetworkNameInputProps) {
  const [draft, setDraft] = useState(name);

  const check = checkNetworkName(draft, name, existingNames);
  const invalid = check === 'empty' || check === 'duplicate';

  const commit = () => {
    if (check === 'ok') {
      onRename(draft.trim());
    } else {
      setDraft(name);
    }
  };

  return (
    <input
      className={`min-w-0 flex-1 border-none bg-transparent text-sm focus:outline-none ${
        invalid ? 'text-[var(--error)]' : 'text-text-primary'
      }`}
      value={draft}
      aria-label="Network name"
      aria-invalid={invalid}
      title={
        check === 'empty'
          ? 'Name cannot be empty'
          : check === 'duplicate'
            ? 'Another network already uses this name'
            : undefined
      }
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(name);
        }
      }}
    />
  );
}

export function NetworkPanel() {
  const networks = useStore((s) => s.networks);
  const addNetwork = useStore((s) => s.addNetwork);
  const updateNetwork = useStore((s) => s.updateNetwork);
  const removeNetwork = useStore((s) => s.removeNetwork);

  const [newName, setNewName] = useState('');
  const [newDriver, setNewDriver] = useState<NetworkConfig['driver']>('bridge');

  const handleAdd = () => {
    const name = newName.trim();
    if (!name) return;
    if (networks.some((n) => n.name === name)) return;
    addNetwork({ name, driver: newDriver });
    setNewName('');
    setNewDriver('bridge');
  };

  return (
    <div className="p-3">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-text-secondary">
        Networks
      </h2>

      {networks.length === 0 && (
        <p className="mb-2 text-xs text-text-muted">No networks yet</p>
      )}

      <div className="mb-3 space-y-2">
        {networks.map((net, index) => (
          <div
            key={index}
            className="flex items-center gap-1 rounded border border-subtle bg-elevated/50 px-2 py-1.5"
          >
            <NetworkNameInput
              key={net.name}
              name={net.name}
              existingNames={networks.map((n) => n.name)}
              onRename={(newName) => updateNetwork(net.name, { ...net, name: newName })}
            />
            <select
              className="rounded border border-subtle bg-elevated px-1 py-0.5 text-xs text-text-secondary"
              value={net.driver}
              onChange={(e) =>
                updateNetwork(net.name, {
                  ...net,
                  driver: e.target.value as NetworkConfig['driver'],
                })
              }
            >
              {DRIVERS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
            <button
              onClick={() => removeNetwork(net.name)}
              className="text-xs text-text-muted hover:text-[var(--error)]"
            >
              ✕
            </button>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-1">
        <input
          className="flex-1 w-full rounded border border-subtle bg-elevated px-2 py-1.5 text-sm text-text-primary placeholder-text-muted focus:border-accent focus:outline-none"
          placeholder="network name"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && handleAdd()}
        />
        <select
          className="rounded border border-subtle bg-elevated px-1 py-1.5 text-xs text-text-secondary"
          value={newDriver}
          onChange={(e) => setNewDriver(e.target.value as NetworkConfig['driver'])}
        >
          {DRIVERS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
        <button
          onClick={handleAdd}
          className="rounded bg-accent/10 text-accent hover:bg-accent/20 px-2 py-1 text-xs transition-colors"
          data-testid="add-network-btn"
        >
          +
        </button>
      </div>
    </div>
  );
}
