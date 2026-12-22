import { type FormEvent, useEffect, useRef, useState } from 'react'

import { Glyph } from '@tsugo/docs/glyph'
import { type Entry, find } from '@tsugo/docs/search'

export default function Search({ index, label }: { index: string; label: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')

  const results = entries ? find(entries, query) : []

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

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'k' || !(event.metaKey || event.ctrlKey)) return

      event.preventDefault()

      void open()
    }

    addEventListener('keydown', onKey)

    return () => removeEventListener('keydown', onKey)
  })

  function goToFirst(event: FormEvent) {
    event.preventDefault()

    if (results[0]) go(results[0].href)
  }

  function go(href: string) {
    dialog.current?.close()
    location.assign(href)
  }

  return (
    <>
      <button type="button" className="docs-search" onClick={open} aria-label={label}>
        <Glyph name="search" />

        <span>{label}</span>

        <kbd>⌘K</kbd>
      </button>

      <dialog
        ref={dialog}
        className="docs-dialog"
        aria-label={label}
        onClick={event => event.target === dialog.current && dialog.current.close()}
      >
        <form onSubmit={goToFirst}>
          <input
            type="search"
            autoFocus
            autoComplete="off"
            placeholder={label}
            aria-label={label}
            value={query}
            onChange={event => setQuery(event.target.value)}
          />
        </form>

        {failed && <p role="alert">The search is not available. Try again.</p>}

        {entries && query.trim() && !results.length && <p>{`0: ${query}`}</p>}

        <ul>
          {results.map(({ href, page, heading, excerpt }) => (
            <li key={href}>
              <a href={href} onClick={() => dialog.current?.close()}>
                <strong>{heading ? `${page} › ${heading}` : page}</strong>

                <span>{excerpt}</span>
              </a>
            </li>
          ))}
        </ul>
      </dialog>
    </>
  )
}
