import type { Load, Page } from '@tsugo/core'

import { listMessages } from '@/models/message'

export async function load({ errors }: Load) {
  return { messages: await listMessages(), error: errors.text?.[0] }
}

export default function MessagesPage({ messages, error }: Page<typeof load>) {
  return (
    <main className="messages">
      <title>Messages</title>

      <turbo-channel name="messages" />

      <h1>Messages</h1>

      <p>Open this page in two windows, and send a message. The other window shows it too.</p>

      <form method="post" action="/messages">
        <input name="text" aria-label="Message" placeholder="Write a message" autoComplete="off" required />

        <button>Send</button>
      </form>

      {error && <p role="alert">{error}</p>}

      <ul>
        {messages.map(({ id, text }) => <li key={id} id={`message_${id}`}>{text}</li>)}
      </ul>
    </main>
  )
}
