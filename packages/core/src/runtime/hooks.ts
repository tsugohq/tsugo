// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the build checks the real type, in .tsugo/check.ts
type Ctx = any

export type Before = (ctx: Ctx) => unknown

export type After = (ctx: Ctx, response: Response) => unknown

export type Around = (ctx: Ctx, next: () => Promise<Response>) => Response | Promise<Response>

export type HookSet = { before: Before[]; after: After[]; around: Around[] }

export const NO_HOOKS: HookSet = { before: [], after: [], around: [] }

/** Joins the hooks from general to specific. "after" goes in the other direction. A function runs one time. */
export function joinHooks(parts: Array<Partial<HookSet>>): HookSet {
  const unique = <T>(list: T[]) => [...new Set(list)]

  return {
    before: unique(parts.flatMap(({ before = [] }) => before)),
    around: unique(parts.flatMap(({ around = [] }) => around)),
    after: unique(parts.toReversed().flatMap(({ after = [] }) => after)),
  }
}

/** Runs around → before → handler → after. A Response from "before" stops the request. */
export function runHooks({ before, after, around }: HookSet, ctx: Record<string, unknown>, handler: () => Promise<Response>): Promise<Response> {
  const center = async () => {
    for (const hook of before) {
      const result = await hook(ctx)

      if (result instanceof Response) return result

      if (result !== undefined && result !== null) addToContext(ctx, result, hook)
    }

    let response = await handler()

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

  return run()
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
