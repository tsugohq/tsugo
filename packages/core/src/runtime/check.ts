import type { ReactElement } from 'react'

import type { Dep } from '@tsugo/core/runtime/deps'
import type { Flash } from '@tsugo/core/runtime/flash'
import type { Errors, Input, Schema } from '@tsugo/core/runtime/input'
import type { Report } from '@tsugo/core/runtime/report'
import type { Seo } from '@tsugo/core/runtime/seo'
import type { Context, Initializer, Load, Loader, Page } from '@tsugo/core/runtime/types'

type IsAny<T> = 0 extends 1 & T ? true : false

/** A hook without a known type gives nothing, so `any` cannot turn the check off. */
type Known<T> = IsAny<T> extends true ? never : T

/** A hook that can return nothing gives only optional values. */
type Given<R> = [Extract<R, void | undefined | null>] extends [never] ? Exclude<R, Response> : Partial<Exclude<R, Response | void | undefined | null>>

/** A hook that gives nothing must give an empty object. With `never`, the check would accept all functions. */
type Filled<T> = [T] extends [never] ? object : T

/** The box keeps { a } | { b } of one hook as "one of the two", and not as both. */
type Boxed<H, Name extends string> = H extends { action: (...args: never[]) => infer R } ? (IsFor<H, Name> extends true ? { box: Filled<Sure<H, Given<Known<Awaited<R>>>>> } : never) : never

/** In a list, TypeScript gives each object the keys of the others, as "undefined". */
type Has<H, Key extends string> = Key extends keyof H ? ([Exclude<H[Key], undefined>] extends [never] ? false : true) : false

/** With a condition, nobody knows if the hook runs. */
type Sure<H, Values> = true extends Has<H, 'if'> | Has<H, 'unless'> ? Partial<Values> : Values

/** TypeScript knows the names of "only" and "except" if the list ends with "as const". Without it, the hook can be for each function. */
type IsFor<H, Name extends string> = H extends { only: ReadonlyArray<infer Names> } ? Matches<Name, Names> : H extends { except: ReadonlyArray<infer Names> } ? (string extends Names ? true : Name extends Names ? false : true) : true

type Matches<Name extends string, Names> = string extends Name | Names ? true : Name extends Names ? true : false

type Join<U> = (U extends unknown ? (value: U) => void : never) extends (value: infer I) => void ? I : never

type HooksIn<M, Name extends string> = M extends { before: infer List extends readonly unknown[] } ? Boxed<Known<List[number]>, Name> : never

type Unbox<T> = T extends { box: infer V } ? V : unknown

/** What the `before` hooks of these files add to the context, for all the functions or for the one with this name. */
export type Provided<Files extends readonly unknown[], Name extends string = string> = Unbox<Join<{ [F in keyof Files]: HooksIn<Files[F], Name> }[number]>>

type Property<M, Name extends string> = M extends Record<Name, infer V> ? V : undefined

type SchemaOf<M> = Property<M, 'schema'> extends infer S ? (S extends Schema ? S : undefined) : undefined

/** One function of a file with many actions, as if it were alone in its file. */
export type Part<M, Name extends string> = { default: Property<M, Name>; schema: Property<Property<M, 'schemas'>, Name> }

/** JSON changes a Date to text, and drops functions. */
export type Json<T> = T extends { toJSON(): infer J } ? J : T extends string | number | boolean | null | undefined ? T : T extends ReadonlyArray<infer U> ? Array<Json<U>> : T extends object ? { [K in keyof T]: Json<T[K]> } : never

type Output<F> = F extends (...args: never[]) => infer R ? Json<Exclude<Awaited<R>, Response | ReactElement | void>> : never

/** What the browser sends to an action, and what it receives. */
export type Call<M> = {
  input: SchemaOf<M> extends infer S ? (S extends Schema ? NonNullable<S['~standard']['types']>['input'] : undefined) : undefined
  output: Output<RunOf<M>>
}

/** What a plugin can know about an action. With `isEmpty`, the function returns nothing. */
export type Described<M> = Call<M> & { isEmpty: RunOf<M> extends (...args: never[]) => infer R ? ([Awaited<R>] extends [void | null | undefined] ? true : false) : false }

type Values<Files extends readonly unknown[]> = Provided<Files>

export type LoadOf<M> = M extends { load: infer F } ? F : () => void

export type RunOf<M> = Property<M, 'default'>

export type HooksOf<M> = M extends { before: infer List } ? List : []

export type LoadCheck<Files extends readonly unknown[]> = (ctx: Load & Values<Files> & { options: never }) => unknown

export type ActionCheck<Files extends readonly unknown[], M, Name extends string = string> = (ctx: Context & Provided<Files, Name> & { input: Input<SchemaOf<M>>; flash: Flash }) => unknown

/** Go receives JSON, so a Date is text. It can use the values of the hooks, and these of the context. */
export type GoCheck<Files extends readonly unknown[], Params> = (ctx: Json<Values<Files> & Pick<Context, 'settings' | 'route' | 'url' | 'fullUrl'> & { params: Params }>) => unknown

/** A function in config/initializers. */
export type InitializerCheck = (ctx: Initializer) => unknown

/** The function of config/errors.ts. */
export type ErrorsCheck = (ctx: Initializer) => Report | Promise<Report>

/** A function in the folder of a plugin, for example app/channels. */
export type PluginCheck<Files extends readonly unknown[]> = (ctx: Context & Values<Files>) => unknown

export type SeoOf<M> = Property<M, 'seo'>

/** The values of a page about itself. A function receives the data of its `load`. */
export type SeoCheck<M> = undefined | false | Seo | ((data: Page<LoadOf<M> extends infer L extends Loader ? L : () => object>) => Seo | false)

/** A person opens a live page by its address, so nobody gives it a value. */
export type LiveCheck = (props: object) => unknown

export type RescueOf<M> = M extends { rescue: infer List } ? List : []

/** An error can come before the hooks give their values, so "rescue" gets only the context of all the requests. */
export type RescueCheck = Hooks<Context & { flash: Flash }, (error: unknown, ctx: Context & { flash: Flash }) => Answer | Promise<Answer>>

type Answer = Response | void | undefined | null

type InHook<Files extends readonly unknown[]> = Context & Values<Files> & { errors: Errors; flash: Flash }

export type HooksCheck<Files extends readonly unknown[]> = Hooks<InHook<Files>, (ctx: InHook<Files>) => unknown>

type Hooks<Ctx, Run> = ReadonlyArray<{ action: Run; only?: readonly string[]; except?: readonly string[]; if?: (ctx: Ctx) => unknown; unless?: (ctx: Ctx) => unknown }>

export type { Dep }
