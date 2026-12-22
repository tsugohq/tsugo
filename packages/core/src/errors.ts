/** A mistake in the app. The CLI prints only the message, without a stack. */
export class TsugoError extends Error {
  override name = 'TsugoError'
}
