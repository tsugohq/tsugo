import { type MouseEvent, useState } from 'react'

export default function Copy() {
  const [done, setDone] = useState(false)

  async function copy(event: MouseEvent<HTMLButtonElement>) {
    const code = event.currentTarget.closest('.docs-code')?.querySelector('pre')

    await navigator.clipboard.writeText(code?.innerText ?? '')

    setDone(true)
    setTimeout(() => setDone(false), 1500)
  }

  return (
    <button type="button" className="docs-copy" onClick={copy} aria-label="Copy the code">
      {done ? '✓' : '⧉'}
    </button>
  )
}
