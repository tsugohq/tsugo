type Message = { id: number; text: string }

/** Only for the example: the memory is empty after a restart. In your app, use a database. */
const messages: Message[] = []

export async function listMessages() {
  return messages.toReversed()
}

export async function createMessage(text: string) {
  messages.push({ id: messages.length + 1, text })
}
