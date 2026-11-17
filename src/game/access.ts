function normalizeOrigin(value: string): string | null {
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

function configuredAdminOrigins(): string[] {
  const configured = String(import.meta.env.VITE_ADMIN_ORIGIN ?? '')
  if (!configured) return []

  const origins: string[] = configured
    .split(',')
    .map((value: string) => normalizeOrigin(value.trim()))
    .filter((value: string | null): value is string => value != null)

  // The public site is available with and without www. Both aliases host the
  // same protected admin route, so either may be the iframe parent.
  for (const origin of [...origins]) {
    const url = new URL(origin)
    if (url.hostname.startsWith('www.')) {
      origins.push(`${url.protocol}//${url.hostname.slice(4)}${url.port ? `:${url.port}` : ''}`)
    } else if (!url.hostname.includes('localhost') && !/^\d+(?:\.\d+){3}$/.test(url.hostname)) {
      origins.push(`${url.protocol}//www.${url.hostname}${url.port ? `:${url.port}` : ''}`)
    }
  }

  return [...new Set(origins)]
}

export function parentAdminOrigin(): string | null {
  if (window.self === window.top) return null

  const ancestor = window.location.ancestorOrigins?.[0]
  if (ancestor) return normalizeOrigin(ancestor)

  if (document.referrer) return normalizeOrigin(document.referrer)
  return null
}

export function isTrustedAdminEmbed(): boolean {
  // Local development remains directly accessible for design and debugging.
  if (import.meta.env.DEV) return true

  const parent = parentAdminOrigin()
  if (!parent) return false
  return configuredAdminOrigins().includes(parent)
}

export function adminMessageTargetOrigin(): string {
  const parent = parentAdminOrigin()
  if (parent && configuredAdminOrigins().includes(parent)) return parent
  return configuredAdminOrigins()[0] ?? '*'
}
