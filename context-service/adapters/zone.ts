import { ZoneData } from '../../shared/models'

export interface ZoneAdapter {
  fetch(userId: string): Promise<ZoneData | null>
}

// STUB: returns hardcoded blood panel. Real impl calls the Healf Zone API.
export class MockZoneAdapter implements ZoneAdapter {
  async fetch(userId: string): Promise<ZoneData | null> {
    if (!userId.startsWith('member-')) return null

    return {
      bloodPanel: [
        { marker: 'ferritin',     value: 8,   flag: 'low',    testedAt: Date.now() - 86_400_000 * 3 },
        { marker: 'vitamin_d',    value: 42,  flag: 'normal', testedAt: Date.now() - 86_400_000 * 3 },
        { marker: 'b12',          value: 180, flag: 'low',    testedAt: Date.now() - 86_400_000 * 3 },
        { marker: 'testosterone', value: 12,  flag: 'normal', testedAt: Date.now() - 86_400_000 * 3 },
      ],
      fetchedAt: Date.now(),
    }
  }
}
