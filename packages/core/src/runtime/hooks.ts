import { drop } from '@tsugo/core/runtime/drop'
import { Invalid } from '@tsugo/core/runtime/input'
import { headersOf, replyOf } from '@tsugo/core/runtime/reply'

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the build checks the real type, in .tsugo/check.ts
type Ctx = any

export type Before = (ctx: Ctx) => unknown

export type After = (ctx: Ctx, response: Response) => unknown

export type Around = (ctx: Ctx, next: () => Promise<Response>) => Response | Promise<Response>

/** Changes an error into an answer. Without a Response, the next one gets the error. */
export type Rescue = (error: unknown, ctx: Ctx) => unknown

/** One line of a list. The build checks its names, and removes the lines that are for other functions of the file. */
export type Hook<Run> = {
  action: Run

  /** The functions of the file that it is for. */
  only?: readonly string[]

  /** The functions of the file that it is not for. */
  except?: readonly string[]

  /** It runs only if this gives a true value. */
  if?: (ctx: Ctx) => unknown

  /** It does not run if this gives a true value. */
  unless?: (ctx: Ctx) => unknown
}

export type HookSet = { before: Array<Hook<Before>>; after: Array<Hook<After>>; around: Array<Hook<Around>>; rescue: Array<Hook<Rescue>> }

/** These hooks can refuse a person. The build cannot know if they do it. */
export const isGuarded = ({ before, around }: HookSet) => before.length + around.length > 0

export const HOOK_KEYS = ['action', 'only', 'except', 'if', 'unless']

/** The names that a file can export. */
export const HOOKS = ['before', 'after', 'around', 'rescue'] as const

export const NO_HOOKS: HookSet = { before: [], after: [], around: [], rescue: [] }

/** Joins the hooks from general to specific. "after" and "rescue" go in the other direction. */
export function joinHooks(parts: Array<Partial<HookSet>>): HookSet {
  return {
    before: parts.flatMap(({ before = [] }) => before),
    around: parts.flatMap(({ around = [] }) => around),
    after: parts.toReversed().flatMap(({ after = [] }) => after),
    rescue: parts.toReversed().flatMap(({ rescue = [] }) => rescue),
  }
}

/** Without the lines that are for other functions of the file. */
export const hooksFor = (part: string, { before = [], after = [], around = [], rescue = [] }: Partial<HookSet>): HookSet => {
  const isFor = ({ only, except }: Hook<unknown>) => (only ? only.includes(part) : !except?.includes(part))

  return { before: before.filter(isFor), after: after.filter(isFor), around: around.filter(isFor), rescue: rescue.filter(isFor) }
}

const isOn = async (hook: Hook<unknown>, ctx: Ctx) => (!hook.if || Boolean(await hook.if(ctx))) && (!hook.unless || !(await hook.unless(ctx)))

/**
 * The functions that run now. The area and the file can have the same one, and it runs one time.
 * The condition comes just before the function, so it sees what the lines above gave.
 */
async function* actionsOf<Run>(hooks: Array<Hook<Run>>, ctx: Ctx): AsyncGenerator<Run> {
  const done = new Set<Run>()

  for (const hook of hooks) {
    if (done.has(hook.action) || !(await isOn(hook, ctx))) continue

    done.add(hook.action)

    yield hook.action
  }
}

/** Runs around → before → handler → after. A Response from "before" stops the request. An error from any of them goes to "rescue". */
export async function runHooks({ before, after, around, rescue }: HookSet, ctx: Record<string, unknown>, handler: () => Promise<Response>): Promise<Response> {
  const headers = headersOf(replyOf(ctx))

  const center = async () => {
    for await (const hook of actionsOf(before, ctx)) {
      const result = await hook(ctx)

      if (result instanceof Response) return result

      if (result !== undefined && result !== null) addToContext(ctx, result, hook)
    }

    // An "after" hook sees the complete headers.
    let response = headers.add(await handler())

    for await (const hook of actionsOf(after, ctx)) {
      const result = await hook(ctx, response)

      if (result instanceof Response) {
        drop(response, result)

        response = result
      }
    }

    return response
  }

  // "next" can run again, for example to try one more time. Then the same hooks run again too.
  const runFrom = async (index: number, done: Around[]): Promise<Response> => {
    const hook = around[index]

    if (!hook) return center()

    const { action } = hook

    if (done.includes(action) || !(await isOn(hook, ctx))) return runFrom(index + 1, done)

    const response = await action(ctx, () => runFrom(index + 1, [...done, action]))

    if (!(response instanceof Response)) throw new Error(`The "around" hook ${nameOf(action)} must return the response of next()`)

    return response
  }

  // Data that is not valid is an answer already, and "rescue" can give it another format.
  const rescued = async (error: unknown) => {
    for await (const hook of actionsOf(rescue, ctx)) {
      const result = await hook(error, ctx)

      if (result instanceof Response) return result

      if (result !== undefined && result !== null) throw new Error(`The hook ${nameOf(hook)} must return a Response or nothing`, { cause: error })
    }
  }

  try {
    const response = await runFrom(0, [])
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

/** A function that is written in the line itself gets the name "action" from JavaScript. */
const nameOf = ({ name }: { name: string }) => (name && name !== 'action' ? name : 'without a name')
