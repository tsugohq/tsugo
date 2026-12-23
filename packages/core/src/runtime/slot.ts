import { createElement, useEffect, useRef, useState } from 'react'

export const SLOT = 'tsugo-slot'

/** The children of an island: HTML of the server that the island can show, hide or move. */
export type Children = {
  html: string

  /** The places where the island shows them now. Only the browser fills it. */
  shown: Set<HTMLElement>
}

type Props = {
  value: Children

  /** The HTML can contain other islands, and somebody must start and stop them. */
  onChange?: () => void
}

/** React writes the HTML one time, and never changes what is inside. */
export function Slot({ value, onChange }: Props) {
  const [html] = useState(value.html)
  const ref = useRef<HTMLElement>(null)

  useEffect(() => {
    const element = ref.current!

    // React cannot stop another root while it does its own work.
    const tell = () => queueMicrotask(() => onChange?.())

    value.shown.add(element)
    tell()

    return () => {
      value.shown.delete(element)
      tell()
    }
  }, [value, onChange])

  return createElement(SLOT, { ref, style: { display: 'contents' }, suppressHydrationWarning: true, dangerouslySetInnerHTML: { __html: html } })
}
