import { type SubmitEvent, useState } from 'react'
import { http } from '@tsugo/core/http'

/** Sends the name to Go, and the dog says the answer. */
export default function HelloForm() {
  const [answer, setAnswer] = useState('')

  async function send(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()

    const name = String(new FormData(event.currentTarget).get('name'))
    const result = await http.post('/hello', { body: { name } })

    setAnswer(result.ok ? result.data.text : (result.errors.name?.[0] ?? 'Try again'))
  }

  return (
    <>
      <form onSubmit={send}>
        <input name="name" aria-label="Your name" placeholder="Your name" autoComplete="given-name" required />

        <button>Ask Go</button>
      </form>

      <div className={answer ? 'shiba glad' : 'shiba'}>
        <p className="bubble" role="status">{answer || 'What is your name?'}</p>

        <img key={answer} src={answer ? '/shiba.svg#glad' : '/shiba.svg'} alt="" width="400" height="236" />
      </div>
    </>
  )
}
