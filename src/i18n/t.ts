import { getLocale } from './locale'
import { CATALOG, type MessageKey } from './messages'

export type TVars = Record<string, string | number>

export function t(key: MessageKey, vars?: TVars): string {
  const locale = getLocale()
  let text = CATALOG[locale][key] ?? CATALOG.en[key] ?? key
  if (vars) {
    for (const [name, value] of Object.entries(vars)) {
      text = text.replaceAll(`{${name}}`, String(value))
    }
  }
  return text
}

export function tt(key: string, vars?: TVars): string {
  return t(key as MessageKey, vars)
}
