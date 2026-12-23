/** A mistake of the person. The CLI prints only the message, without a stack. */
export class Mistake extends Error {
  override name = 'Mistake'
}

/** The core has its own class, and "tsugo new" works without the core. */
export const isMistake = (error: unknown): error is Error => error instanceof Error && ['Mistake', 'TsugoError'].includes(error.name)
