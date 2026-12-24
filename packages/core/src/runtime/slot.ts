import { createElement, useEffect, useRef, useState } from 'react'

import { type Children, SLOT } from '@tsugo/core/runtime/children'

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
