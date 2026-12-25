import { z } from 'zod'

/** The language of the error messages. For another one, change "en", for example to "pt" or "es". */
export default function zod() {
  z.config(z.locales.en())
}
