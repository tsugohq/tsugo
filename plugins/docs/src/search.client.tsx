import { type FormEvent, type KeyboardEvent as KeyPress, useEffect, useRef, useState } from 'react'

import { Glyph } from '@tsugo/plugins/docs/glyph'
import type { Labels } from '@tsugo/plugins/docs/options'
import { type Entry, find, inFolder, markWords, OPEN_SEARCH } from '@tsugo/plugins/docs/search'

type Props = {
  index: string
  labels: Pick<Labels, 'search' | 'all' | 'noResults' | 'searchError'>

  /** With two or more, a person can search in only one of them. */
  sections?: Array<{ folder: string; title: string }>
}

export default function Search({ index, labels, sections = [] }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [failed, setFailed] = useState(false)

  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState<string | null>(null)
  const [active, setActive] = useState(0)

  const folders = sections.map(section => section.folder)
  const chosen = entries && folder !== null ? inFolder(entries, folder, folders) : entries
  const results = chosen ? find(chosen, query) : []

  async function open() {
    dialog.current?.showModal()

    if (entries) return

    try {
      const response = await fetch(index)

      if (!response.ok) throw new Error(String(response.status))

      setEntries(await response.json())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }

  const close = () => dialog.current?.close()

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'k' || !(event.metaKey || event.ctrlKey)) return

      event.preventDefault()

      if (dialog.current?.open) close()
      else void open()
    }

    addEventListener('keydown', onKey)
    addEventListener(OPEN_SEARCH, open)

    return () => {
      removeEventListener('keydown', onKey)
      removeEventListener(OPEN_SEARCH, open)
    }
  })

  useEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function move(event: KeyPress) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key]

    if (!step || !results.length || event.nativeEvent.isComposing) return

    event.preventDefault()

    setActive((active + step + results.length) % results.length)
  }

  function search(text: string) {
    setQuery(text)
    setActive(0)
  }

  function choose(next: string | null) {
    setFolder(next)
    setActive(0)

    dialog.current?.querySelector('input')?.focus()
  }

  function goToActive(event: FormEvent) {
    event.preventDefault()

    const result = results[active]

    if (!result) return

    close()
    location.assign(result.href)
  }

  return (
    <>
      <button type="button" className="docs-search" onClick={open} aria-label={labels.search}>
        <Glyph name="search" />

        <span>{labels.search}</span>

        <kbd>⌘K</kbd>
      </button>

      <dialog
        ref={dialog}
        className="docs-dialog"
        aria-label={labels.search}
        onClick={event => event.target === dialog.current && close()}
      >
        <form onSubmit={goToActive}>
          <Glyph name="search" />

          <input
            type="search"
            className="docs-dialog-input"
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls="docs-results"
            aria-activedescendant={results.length ? `docs-result-${active}` : undefined}
            aria-label={labels.search}
            autoFocus
            autoComplete="off"
            enterKeyHint="go"
            placeholder={labels.search}
            value={query}
            onChange={event => search(event.target.value)}
            onKeyDown={move}
          />

          <button type="button" onClick={close}>ESC</button>
        </form>

        {sections.length > 1 && (
          <div className="docs-filter">
            {[{ folder: null, title: labels.all }, ...sections].map(section => (
              <button key={section.folder} type="button" aria-pressed={section.folder === folder} onClick={() => choose(section.folder)}>
                {section.title}
              </button>
            ))}
          </div>
        )}

        {failed && <p role="alert">{labels.searchError}</p>}

        {entries && query.trim() && !results.length && <p role="status">{`${labels.noResults} “${query.trim()}”`}</p>}

        {results.length > 0 && (
          <ul id="docs-results" role="listbox" aria-label={labels.search}>
            {results.map(({ href, page, heading, excerpt }, i) => (
              <li key={href} role="presentation">
                <a
                  id={`docs-result-${i}`}
                  role="option"
                  aria-selected={i === active}
                  tabIndex={-1}
                  href={href}
                  onPointerMove={() => setActive(i)}
                  onClick={close}
                >
                  <strong>
                    <Marked text={heading ? `${page} › ${heading}` : page} query={query} />
                  </strong>

                  <span>
                    <Marked text={excerpt} query={query} />
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </dialog>
    </>
  )
}

function Marked({ text, query }: { text: string; query: string }) {
  return markWords(text, query).map(({ text, isWord }, i) => (isWord ? <mark key={i}>{text}</mark> : text))
}
