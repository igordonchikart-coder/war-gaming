import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { getLocale, subscribeLocale, type Locale } from './locale'
import { t, type TVars } from './t'
import type { MessageKey } from './messages'

const LocaleContext = createContext<Locale>(getLocale())

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(() => getLocale())
  useEffect(() => subscribeLocale(() => setLocaleState(getLocale())), [])
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>
}

/** Current locale — components re-render when the language toggles. */
export function useLocale(): Locale {
  return useContext(LocaleContext)
}

/** Translate helper bound to the active locale (re-renders with provider). */
export function useT() {
  useLocale()
  return (key: MessageKey, vars?: TVars) => t(key, vars)
}
