import { Glyph } from '@tsugo/plugins/docs/glyph'

/** Changes between light and dark. The choice stays in this browser. */
export default function Mode({ label }: { label: string }) {
  function change() {
    const { style } = document.documentElement
    const isDark = style.colorScheme ? style.colorScheme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
    const next = isDark ? 'light' : 'dark'

    style.colorScheme = next

    localStorage.setItem('tsugo-docs-mode', next)
  }

  return (
    <button type="button" className="docs-icon-button" onClick={change} aria-label={label} title={label}>
      <Glyph name="mode" />
    </button>
  )
}
