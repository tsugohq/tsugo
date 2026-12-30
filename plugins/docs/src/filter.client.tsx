import { useEffect, useRef, useState } from 'react'

import { PAGE } from '@tsugo/core/client/events'

import { Glyph } from '@tsugo/plugins/docs/glyph'
import type { Labels } from '@tsugo/plugins/docs/options'
import { plain, wordsOf } from '@tsugo/plugins/docs/search'

type Props = { labels: Pick<Labels, 'filter' | 'noResults'> }

/** Hides the lines of the menu that do not have the words. The server makes the menu, so this changes only what it shows. */
export default function Filter({ labels }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const wasOpen = useRef(new Map<HTMLDetailsElement, boolean>())

  const [text, setText] = useState('')
  const [isEmpty, setEmpty] = useState(false)

  useEffect(() => {
    const menu = box.current!.closest('#docs-menu')!.querySelector('nav')!

    setEmpty(!filter(menu, wordsOf(text), wasOpen.current))
  }, [text])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const { target } = event

      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return

      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, dialog'))) return

      event.preventDefault()
      field.current?.focus()
    }

    const onPage = () => setText('')

    addEventListener('keydown', onKey)
    document.addEventListener(PAGE, onPage)

    return () => {
      removeEventListener('keydown', onKey)
      document.removeEventListener(PAGE, onPage)
    }
  }, [])

  return (
    <div className="docs-menu-filter" ref={box}>
      <label>
        <Glyph name="filter" />

        <input
          ref={field}
          type="search"
          value={text}
          placeholder={labels.filter}
          aria-label={labels.filter}
          autoComplete="off"
          spellCheck={false}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => event.key === 'Escape' && setText('')}
        />

        <kbd aria-hidden="true">/</kbd>
      </label>

      <p role="status">{isEmpty && `${labels.noResults} “${text}”`}</p>
    </div>
  )
}

/** Gives false if nothing in the menu has the words. */
function filter(menu: Element, words: string[], wasOpen: Map<HTMLDetailsElement, boolean>): boolean {
  const has = (element: Element | null) => words.every(word => plain(element?.textContent ?? '').includes(word))

  /** A folder with the words shows all that it has. */
  const show = (item: Element, isShown: boolean): boolean => {
    const folder = item.matches('details, section') ? item : item.querySelector(':scope > details')

    if (!folder) return toggle(item, isShown || has(item))

    const all = isShown || has(folder.querySelector(':scope > :is(summary, strong)'))
    const any = [...folder.querySelectorAll(':scope > ul > li')].map(line => show(line, all)).some(Boolean)

    if (folder instanceof HTMLDetailsElement) {
      if (!wasOpen.has(folder)) wasOpen.set(folder, folder.open)

      folder.open = words.length ? any : wasOpen.get(folder)!
    }

    return toggle(item, any)
  }

  const parts = [...menu.querySelectorAll('.docs-part')].map(part => {
    const folders = [...part.querySelectorAll(':scope > :is(details, section)')].map(folder => show(folder, false))

    return toggle(part, folders.some(Boolean))
  })

  if (!words.length) wasOpen.clear()

  return parts.some(Boolean)
}

function toggle(element: Element, isShown: boolean): boolean {
  element.toggleAttribute('hidden', !isShown)

  return isShown
}
