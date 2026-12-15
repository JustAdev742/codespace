import type { BootOptions } from '../boot';

/**
 * ONLINE team entry point (owner: Online & Infrastructure agent).
 * Registers services (economy, inventory, garage, properties, progression, saves) for every
 * mode, and — when mode === 'online' — the network client, replication and online UI.
 */
export async function registerServices(_boot: BootOptions): Promise<void> {
  // Implemented by the Online & Infrastructure team.
}
