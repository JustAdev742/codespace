import { describe, expect, it } from 'vitest';
import type { Capabilities, Status } from '../api/types';
import { ALL_CAPABILITIES, capabilitiesOf } from './app';

describe('capabilities', () => {
  it('lets a desktop server, which does not send the field, do everything', () => {
    expect(capabilitiesOf(null)).toBe(ALL_CAPABILITIES);
    expect(capabilitiesOf({} as Status)).toBe(ALL_CAPABILITIES);
    const flags = Object.entries(ALL_CAPABILITIES).filter(([name]) => name !== 'platform');
    expect(flags.length).toBeGreaterThan(0);
    expect(flags.every(([, allowed]) => allowed === true)).toBe(true);
    expect(ALL_CAPABILITIES.platform).toBe('desktop');
  });

  it('uses what the web app reports', () => {
    const web: Capabilities = { ...ALL_CAPABILITIES, platform: 'web', workspaces: false, run_code: false };
    expect(capabilitiesOf({ capabilities: web } as Status)).toBe(web);
  });
});
