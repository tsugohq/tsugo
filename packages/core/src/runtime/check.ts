import type { Report } from '@tsugo/core/runtime/report'
import type { ReactElement } from 'react'

import type { Dep } from '@tsugo/core/runtime/deps'
import type { Flash } from '@tsugo/core/runtime/flash'
import type { Errors, Input, Schema } from '@tsugo/core/runtime/input'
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
type Boxed<H> = H extends (...args: never[]) => infer R ? { box: Filled<Given<Known<Awaited<R>>>> } : never

type Join<U> = (U extends unknown ? (value: U) => void : never) extends (value: infer I) => void ? I : never

type HooksIn<M> = M extends { before: infer List extends readonly unknown[] } ? Boxed<Known<List[number]>> : never

type Unbox<T> = T extends { box: infer V } ? V : unknown

/** What the `before` hooks of these files add to the context. */
export type Provided<Files extends readonly unknown[]> = Unbox<Join<{ [F in keyof Files]: HooksIn<Files[F]> }[number]>>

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

type Values<Files extends readonly unknown[]> = Provided<Files>

export type LoadOf<M> = M extends { load: infer F } ? F : () => void

export type RunOf<M> = Property<M, 'default'>

export type HooksOf<M> = M extends { before: infer List } ? List : []

export type LoadCheck<Files extends readonly unknown[]> = (ctx: Load & Values<Files> & { options: never }) => unknown

export type ActionCheck<Files extends readonly unknown[], M> = (ctx: Context & Values<Files> & { input: Input<SchemaOf<M>>; flash: Flash }) => unknown

/** Go receives JSON, so a Date is text. It can use the values of the hooks, and these of the context. */
export type GoCheck<Files extends readonly unknown[], Params> = (ctx: Json<Values<Files> & Pick<Context, 'settings' | 'url' | 'fullUrl'> & { params: Params }>) => unknown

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
export type RescueCheck = ReadonlyArray<(error: unknown, ctx: Context & { flash: Flash }) => Answer | Promise<Answer>>

type Answer = Response | void | undefined | null

export type HooksCheck<Files extends readonly unknown[]> = ReadonlyArray<(ctx: Context & Values<Files> & { errors: Errors; flash: Flash }) => unknown>

export type { Dep }
