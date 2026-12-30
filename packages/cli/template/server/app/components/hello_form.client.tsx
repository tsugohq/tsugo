import { type SubmitEvent, useState } from 'react'
import { http } from '@tsugo/core/http'

export default function HelloForm() {
  const [text, setText] = useState('')

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()

    const name = String(new FormData(event.currentTarget).get('name'))
    const result = await http.post('/hello', { body: { name } })

    setText(result.ok ? result.data.text : (result.errors.name?.[0] ?? 'Try again'))
  }

  return (
    <>
      <form onSubmit={send}>
        <input name="name" aria-label="Your name" placeholder="Your name" autoComplete="given-name" required />

        <button>Ask Go</button>
      </form>

      <p role="status">{text}</p>
    </>
  )
}
