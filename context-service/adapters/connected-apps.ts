import { ConnectedAppData } from '../../shared/models'

export interface ConnectedAppsAdapter {
  fetch(userId: string): Promise<ConnectedAppData[]>
}

// STUB: returns hardcoded wearable data. Real impl calls Apple Health / Fitbit OAuth APIs.
export class MockConnectedAppsAdapter implements ConnectedAppsAdapter {
  async fetch(userId: string): Promise<ConnectedAppData[]> {
    if (!userId.startsWith('connected-')) return []

    return [
      {
        source: 'apple_health',
        lastSync: Date.now() - 3_600_000,
        dailySteps: 6200,
        avgSleepHours: 6.1,
        activeCalories: 380,
      },
    ]
  }
}
