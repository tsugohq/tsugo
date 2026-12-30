import { type MouseEvent, useState } from 'react'

import { Glyph } from '@tsugo/plugins/docs/glyph'

type Props = {
  /** Copies the text of this element. Without the other values, the button copies the code next to it. */
  from?: string

  /** Copies the text at this address. */
  file?: string

  /** Copies this. */
  text?: string
  label?: string
}

export default function Copy({ from, file, text, label }: Props) {
  const [done, setDone] = useState(false)

  async function copy(event: MouseEvent<HTMLButtonElement>) {
    if (file) {
      await copyFile(file)
    } else {
      const source = from ? document.querySelector<HTMLElement>(from) : event.currentTarget.closest('.docs-code')?.querySelector('pre')

      await navigator.clipboard.writeText(text ?? source?.innerText ?? '')
    }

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

/** Safari permits a copy only during the click, so the clipboard gets the request, and waits for its text. */
async function copyFile(file: string) {
  const text = fetch(file).then(response => {
    if (!response.ok) throw new Error(`${file}: ${response.status}`)

    return response.text()
  })

  if (typeof ClipboardItem === 'undefined') return navigator.clipboard.writeText(await text)

  await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(value => new Blob([value], { type: 'text/plain' })) })])
}
