import { PurchaseHistory } from '../../shared/models'

export interface PurchaseHistoryAdapter {
  fetch(userId: string): Promise<PurchaseHistory | null>
}

// STUB: returns hardcoded purchase history. Real impl queries the orders service.
export class MockPurchaseHistoryAdapter implements PurchaseHistoryAdapter {
  async fetch(userId: string): Promise<PurchaseHistory | null> {
    if (!userId || userId === 'anon') return null

    return {
      items: [
        { productId: 'iron-complex',       category: 'energy',   purchasedAt: Date.now() - 86_400_000 * 30, repeat: false },
        { productId: 'magnesium-glycinate', category: 'sleep',    purchasedAt: Date.now() - 86_400_000 * 14, repeat: true  },
        { productId: 'vitamin-d3',         category: 'immunity', purchasedAt: Date.now() - 86_400_000 * 7,  repeat: false },
      ],
      fetchedAt: Date.now(),
    }
  }
}
