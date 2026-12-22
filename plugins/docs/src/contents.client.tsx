import { useEffect, useState } from 'react'

type Heading = { id: string; title: string; level: number }

/** The headings of the page. It shows the one that the person reads. */
export default function ContentsList({ headings }: { headings: Heading[] }) {
  const [current, setCurrent] = useState(headings[0]!.id)

  useEffect(() => {
    let frame = 0

    const read = () => {
      const isEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2
      const passed = headings.filter(({ id }) => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) < innerHeight / 4)
      const heading = isEnd && scrollY > 0 ? headings.at(-1) : passed.at(-1)

      setCurrent((heading ?? headings[0]!).id)
    }

    const onScroll = () => {
      cancelAnimationFrame(frame)

      frame = requestAnimationFrame(read)
    }

    read()
    addEventListener('scroll', onScroll, { passive: true })

    return () => {
      cancelAnimationFrame(frame)
      removeEventListener('scroll', onScroll)
    }
  }, [headings])

  return (
    <ul>
      {headings.map(({ id, title, level }) => (
        <li key={id} data-level={level}>
          <a href={`#${id}`} aria-current={id === current ? 'location' : undefined}>{title}</a>
        </li>
      ))}
    </ul>
  )
}
