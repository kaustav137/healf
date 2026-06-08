import { store, ExtractorEntry } from '../db/store'

export type ExtractorRecord = ExtractorEntry

export function getActiveExtractors(): ExtractorRecord[] {
  return [...store.extractors.values()].filter(e => e.enabled)
}

export function getAllExtractors(): ExtractorRecord[] {
  return [...store.extractors.values()]
}

export function upsertExtractor(record: Omit<ExtractorRecord, 'createdAt'>): void {
  const existing = store.extractors.get(record.featureName)
  store.extractors.set(record.featureName, {
    ...record,
    createdAt: existing?.createdAt ?? Date.now(),
  })
}

export function setExtractorEnabled(featureName: string, enabled: boolean): boolean {
  const entry = store.extractors.get(featureName)
  if (!entry) return false
  entry.enabled = enabled
  return true
}
