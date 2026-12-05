export type Locale = 'en' | 'ru'

const STORAGE_KEY = 'munchen1944.locale'

function readStored(): Locale {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === 'en' || raw === 'ru') return raw
  } catch {
    /* ignore */
  }
  return 'ru'
}

let current: Locale = typeof localStorage === 'undefined' ? 'ru' : readStored()
const listeners = new Set<() => void>()

export function getLocale(): Locale {
  return current
}

export function setLocale(next: Locale): void {
  if (next === current) return
  current = next
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    /* ignore */
  }
  for (const fn of listeners) fn()
}

export function toggleLocale(): Locale {
  const next: Locale = current === 'ru' ? 'en' : 'ru'
  setLocale(next)
  return next
}

export function subscribeLocale(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
