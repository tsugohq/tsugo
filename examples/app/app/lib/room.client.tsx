import { type SubmitEvent, useEffect, useRef, useState } from 'react'

export default function Room() {
  const [messages, setMessages] = useState<string[]>([])
  const [isOpen, setOpen] = useState(false)
  const socket = useRef<WebSocket>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>

    function connect() {
      const ws = new WebSocket('/room/ws')

      ws.onopen = () => setOpen(true)
      ws.onmessage = ({ data }) => setMessages(all => [...all, data])

      // A deploy or a bad network closes it, so it starts again.
      ws.onclose = () => {
        setOpen(false)

        timer = setTimeout(connect, 1000)
      }

      socket.current = ws
    }

    connect()

    return () => {
      const ws = socket.current!

      ws.onclose = null

      ws.close()
      clearTimeout(timer)
    }
  }, [])

  function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = event.currentTarget
    const text = String(new FormData(form).get('text')).trim()

    if (!text || !isOpen) return

    socket.current!.send(text)
    form.reset()
  }

  return (
    <>
      <form onSubmit={send} className="new-note">
        <input name="text" aria-label="Message" placeholder="Message" autoComplete="off" />

        <button className="button" disabled={!isOpen}>Send</button>
      </form>

      <ul className="notes" aria-live="polite">
        {messages.map((text, i) => <li key={i}><p>{text}</p></li>)}
      </ul>
    </>
  )
}
