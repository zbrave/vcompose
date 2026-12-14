export type NetworkNameCheck = 'ok' | 'unchanged' | 'empty' | 'duplicate';

/**
 * Checks the text typed into a network's name field against the other networks.
 * `currentName` is the network being renamed; it never counts as a duplicate of itself.
 */
export function checkNetworkName(
  draft: string,
  currentName: string,
  existingNames: string[],
): NetworkNameCheck {
  const name = draft.trim();
  if (name === '') return 'empty';
  if (name === currentName) return 'unchanged';
  if (existingNames.includes(name)) return 'duplicate';
  return 'ok';
}
