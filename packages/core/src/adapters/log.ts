import { callerOf } from '@tsugo/core/runtime/caller'

export type LogFormat = 'text' | 'json'

export type Log = {
  /** One line for each answer. */
  answer: (request: Request, status: number, ms: number) => void

  /** An error of a request, or of something without one, for example a WebSocket. */
  error: (error: unknown, request?: Request) => void
}

/** Text is for a person, and JSON is for a program that reads the logs. */
export function createLog(format: LogFormat): Log {
  if (format === 'json') {
    return {
      answer: (request, status, ms) => console.log(lineOf('info', { ...aboutOf(request), status, ms })),
      error: (error, request) => console.error(lineOf('error', { ...(request && aboutOf(request)), ...detailsOf(error) })),
    }
  }

  return {
    answer(request, status, ms) {
      const { method, path, id } = aboutOf(request)

      console.log(`${method} ${path} ${status} ${ms}ms id=${id}`)
    },

    error(error, request) {
      if (!request) return console.error(error)

      const { method, path, id } = aboutOf(request)

      console.error(`${method} ${path} id=${id}`, error)
    },
  }
}

/** Only the path: the rest of an address can have a token. */
const aboutOf = (request: Request) => ({ method: request.method, path: new URL(request.url).pathname, id: callerOf(request).id })

const lineOf = (level: string, values: object) => JSON.stringify({ time: new Date().toISOString(), level, ...values })

function detailsOf(error: unknown) {
  if (!(error instanceof Error)) return { error: typeof error === 'string' ? error : Bun.inspect(error) }

  // Bun.inspect also shows the cause, and the fields of the error.
  return { error: `${error.name}: ${error.message}`, stack: Bun.inspect(error) }
}
