import { Invalid } from '@tsugo/core/runtime/input'
import { headersOf, replyOf } from '@tsugo/core/runtime/reply'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the build checks the real type, in .tsugo/check.ts
type Ctx = any

export type Before = (ctx: Ctx) => unknown

export type After = (ctx: Ctx, response: Response) => unknown

export type Around = (ctx: Ctx, next: () => Promise<Response>) => Response | Promise<Response>

/** Changes an error into an answer. Without a Response, the next one gets the error. */
export type Rescue = (error: unknown, ctx: Ctx) => unknown

export type HookSet = { before: Before[]; after: After[]; around: Around[]; rescue: Rescue[] }

/** The names that a file can export. */
export const HOOKS = ['before', 'after', 'around', 'rescue'] as const

export const NO_HOOKS: HookSet = { before: [], after: [], around: [], rescue: [] }

/** Joins the hooks from general to specific. "after" and "rescue" go in the other direction. A function runs one time. */
export function joinHooks(parts: Array<Partial<HookSet>>): HookSet {
  const unique = <T>(list: T[]) => [...new Set(list)]

  return {
    before: unique(parts.flatMap(({ before = [] }) => before)),
    around: unique(parts.flatMap(({ around = [] }) => around)),
    after: unique(parts.toReversed().flatMap(({ after = [] }) => after)),
    rescue: unique(parts.toReversed().flatMap(({ rescue = [] }) => rescue)),
  }
}

/** Runs around → before → handler → after. A Response from "before" stops the request. An error from any of them goes to "rescue". */
export async function runHooks({ before, after, around, rescue }: HookSet, ctx: Record<string, unknown>, handler: () => Promise<Response>): Promise<Response> {
  const headers = headersOf(replyOf(ctx))

  const center = async () => {
    for (const hook of before) {
      const result = await hook(ctx)

      if (result instanceof Response) return result

      if (result !== undefined && result !== null) addToContext(ctx, result, hook)
    }

    // An "after" hook sees the complete headers.
    let response = headers.add(await handler())

    for (const hook of after) {
      const result = await hook(ctx, response)

      if (result instanceof Response) response = result
    }

    return response
  }

  const run = around.reduceRight<() => Promise<Response>>((next, hook) => async () => {
    const response = await hook(ctx, next)

    if (!(response instanceof Response)) throw new Error(`The "around" hook ${nameOf(hook)} must return the response of next()`)

    return response
  }, center)

  // Data that is not valid is an answer already, and "rescue" can give it another format.
  const rescued = async (error: unknown) => {
    for (const hook of rescue) {
      const result = await hook(error, ctx)

      if (result instanceof Response) return result

      if (result !== undefined && result !== null) throw new Error(`The hook ${nameOf(hook)} must return a Response or nothing`, { cause: error })
    }
  }

  try {
    const response = await run()
    const other = response instanceof Invalid ? await rescued(response) : undefined

    return other ? headers.add(other, true) : headers.add(response)
  } catch (error) {
    // The browser left, so there is nobody for the answer.
    const response = (ctx.request as Request | undefined)?.signal.aborted ? undefined : await rescued(error)

    if (response) return headers.add(response, true)

    throw error
  }
}

function addToContext(ctx: Record<string, unknown>, result: unknown, hook: Before) {
  if (typeof result !== 'object' || Array.isArray(result)) {
    throw new Error(`The hook ${nameOf(hook)} must return an object, a Response or nothing`)
  }

  for (const [key, value] of Object.entries(result!)) {
    if (key in ctx) throw new Error(`The hook ${nameOf(hook)} returns "${key}", but the context already has it`)

    ctx[key] = value
  }
}

const nameOf = ({ name }: { name: string }) => name || 'without a name'
