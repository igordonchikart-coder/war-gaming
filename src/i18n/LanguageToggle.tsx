import { getLocale, toggleLocale, type Locale } from './locale'
import { t } from './t'
import { useLocale } from './react'

function FlagRu({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={Math.round((size * 2) / 3)} viewBox="0 0 9 6" aria-hidden>
      <rect width="9" height="2" y="0" fill="#fff" />
      <rect width="9" height="2" y="2" fill="#0039a6" />
      <rect width="9" height="2" y="4" fill="#d52b1e" />
    </svg>
  )
}

function FlagEn({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={Math.round((size * 2) / 3)} viewBox="0 0 60 40" aria-hidden>
      <rect width="60" height="40" fill="#012169" />
      <path d="M0 0 60 40M60 0 0 40" stroke="#fff" strokeWidth="8" />
      <path d="M0 0 60 40M60 0 0 40" stroke="#c8102e" strokeWidth="5" />
      <path d="M30 0v40M0 20h60" stroke="#fff" strokeWidth="12" />
      <path d="M30 0v40M0 20h60" stroke="#c8102e" strokeWidth="7" />
    </svg>
  )
}

/** Toggle EN ↔ RU. Shows the active language flag + code. */
export function LanguageToggle() {
  const locale = useLocale()
  const next: Locale = locale === 'ru' ? 'en' : 'ru'
  const title = next === 'ru' ? t('lang.switchToRu') : t('lang.switchToEn')
  return (
    <button
      type="button"
      className="nav-btn nav-btn--lang"
      onClick={() => toggleLocale()}
      title={title}
      aria-label={title}
      aria-pressed={locale === 'ru'}
    >
      {locale === 'ru' ? <FlagRu /> : <FlagEn />}
      <span>{locale === 'ru' ? t('lang.currentRu') : t('lang.currentEn')}</span>
    </button>
  )
}

export function currentLocaleLabel(): string {
  return getLocale() === 'ru' ? t('lang.currentRu') : t('lang.currentEn')
}
