import { type MouseEvent, useState } from 'react'

import { Glyph } from '@tsugo/docs/glyph'

type Props = {
  /** Copies the text of this element. Without it, the button copies the code next to it. */
  from?: string
  label?: string
}

export default function Copy({ from, label }: Props) {
  const [done, setDone] = useState(false)

  async function copy(event: MouseEvent<HTMLButtonElement>) {
    const source = from ? document.querySelector<HTMLElement>(from) : event.currentTarget.closest('.docs-code')?.querySelector('pre')

    await navigator.clipboard.writeText(source?.innerText ?? '')

    setDone(true)
    setTimeout(() => setDone(false), 1500)
  }

  return (
    <button type="button" className={label ? 'docs-button' : 'docs-copy'} data-done={done || undefined} onClick={copy} aria-label={label ?? 'Copy the code'}>
      <Glyph name={done ? 'check' : 'copy'} />

      {label && <span>{label}</span>}
    </button>
  )
}
