import { Glyph } from '@tsugo/plugins/docs/glyph'
import { OPEN_SEARCH } from '@tsugo/plugins/docs/search'

/** A second field for the search in a different place. The window is the one of <Search>. */
export default function SearchButton({ label }: { label: string }) {
  return (
    <button type="button" className="docs-search" onClick={() => dispatchEvent(new Event(OPEN_SEARCH))} aria-label={label}>
      <Glyph name="search" />

      <span>{label}</span>

      <kbd>⌘K</kbd>
    </button>
  )
}
