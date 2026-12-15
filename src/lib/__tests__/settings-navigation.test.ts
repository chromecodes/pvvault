import { describe, expect, it } from 'vitest';
import { LEGACY_SETTINGS_AREAS, SETTINGS_DESTINATIONS } from '../settings-navigation';

describe('Settings navigation inventory', () => {
  it('has unique destination IDs and routes', () => {
    expect(new Set(SETTINGS_DESTINATIONS.map((item) => item.id)).size).toBe(SETTINGS_DESTINATIONS.length);
    expect(new Set(SETTINGS_DESTINATIONS.map((item) => item.route)).size).toBe(SETTINGS_DESTINATIONS.length);
  });

  it('assigns every legacy section to exactly one V1.3 destination', () => {
    const assigned = SETTINGS_DESTINATIONS.flatMap((item) => item.areas);
    expect([...assigned].sort()).toEqual([...LEGACY_SETTINGS_AREAS].sort());
    expect(new Set(assigned).size).toBe(assigned.length);
  });

  it('keeps all five planned destinations', () => {
    expect(SETTINGS_DESTINATIONS.map((item) => item.id)).toEqual([
      'appearance', 'library', 'enhance', 'privacy', 'storage', 'system',
    ]);
  });
});
