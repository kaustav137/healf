import { Intent, UserType, RenderingHints } from '../shared/models'

// Extension point: add new intent×page combinations here without touching any other file.
const RULES: Partial<Record<string, RenderingHints>> = {
  'HEALTH_DRIVEN:homepage': {
    hero: 'health_focused',
    featuredCollection: 'health-essentials',
    showZoneBanner: true,
    productSort: 'health_relevance',
    urgencyBadge: false,
  },
  'HEALTH_DRIVEN:search': {
    hero: 'health_focused',
    featuredCollection: null,
    showZoneBanner: false,
    productSort: 'health_relevance',
    urgencyBadge: false,
  },
  'HEALTH_DRIVEN:product': {
    hero: 'health_focused',
    featuredCollection: null,
    showZoneBanner: true,
    productSort: 'health_relevance',
    urgencyBadge: false,
  },
  'READY_TO_BUY:homepage': {
    hero: 'conversion_focused',
    featuredCollection: 'bestsellers',
    showZoneBanner: false,
    productSort: 'popularity',
    urgencyBadge: true,
  },
  'READY_TO_BUY:search': {
    hero: 'conversion_focused',
    featuredCollection: null,
    showZoneBanner: false,
    productSort: 'popularity',
    urgencyBadge: true,
  },
  'READY_TO_BUY:product': {
    hero: 'conversion_focused',
    featuredCollection: null,
    showZoneBanner: false,
    productSort: 'popularity',
    urgencyBadge: true,
  },
  'LOYAL_RETURNING:homepage': {
    hero: 'returning_user',
    featuredCollection: 'your-favourites',
    showZoneBanner: false,
    productSort: 'personalized',
    urgencyBadge: false,
  },
  'RESEARCHING:homepage': {
    hero: 'health_focused',
    featuredCollection: 'guides-and-bundles',
    showZoneBanner: false,
    productSort: 'health_relevance',
    urgencyBadge: false,
  },
}

const DEFAULT_HINTS: RenderingHints = {
  hero: 'default',
  featuredCollection: null,
  showZoneBanner: false,
  productSort: 'bestseller',
  urgencyBadge: false,
}

export function applyRules(intent: Intent, userType: UserType, pageType: string): RenderingHints {
  const specific = RULES[`${intent}:${pageType}`]
  if (specific) {
    return {
      ...specific,
      // zone banner only makes sense for authenticated zone members
      showZoneBanner: specific.showZoneBanner && userType === UserType.ZONE_MEMBER,
    }
  }
  return DEFAULT_HINTS
}
