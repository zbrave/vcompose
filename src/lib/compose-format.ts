import type { PortMapping, VolumeMapping } from '../store/types';

/** Short Compose syntax for a port mapping: [ip:][host:]container[/protocol] */
export function formatPortMapping(port: PortMapping): string {
  const protocol = port.protocol ? `/${port.protocol}` : '';
  if (port.hostIp) return `${port.hostIp}:${port.host}:${port.container}${protocol}`;
  if (!port.host && port.container) return `${port.container}${protocol}`;
  return `${port.host}:${port.container}${protocol}`;
}

/** Short Compose syntax for a volume: [source:]target[:mode] */
export function formatVolumeMapping(volume: VolumeMapping): string {
  // An anonymous volume has no short form with a mode ("/data:ro" would mean source:target).
  if (!volume.source) return volume.target;
  const mode = volume.mode ? `:${volume.mode}` : '';
  return `${volume.source}:${volume.target}${mode}`;
}

/** True when a volume source is a host path (bind mount) rather than a named volume. */
export function isHostPath(source: string): boolean {
  return (
    source.includes('/') ||
    source.includes('\\') ||
    source.startsWith('.') ||
    source.startsWith('~') ||
    /^[A-Za-z]:/.test(source)
  );
}
