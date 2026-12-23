import { type SubmitEvent, useState } from 'react'
import { http } from '@tsugo/core/http'

export default function NewNote() {
  const [error, setError] = useState('')
  const [isBusy, setBusy] = useState(false)

  async function add(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)

    const result = await http.post('/notes', { body: new FormData(event.currentTarget) })

    if (result.ok) return location.reload()

    setError(result.errors.text?.[0] ?? 'The note was not saved. Try again.')
    setBusy(false)
  }

  return (
    <form onSubmit={add} className="new-note">
      <input name="text" aria-label="New note" placeholder="New note" autoComplete="off" aria-invalid={Boolean(error)} />

      <button className="button" disabled={isBusy}>Add</button>

      {error && <p role="alert" className="error">{error}</p>}
    </form>
  )
}
