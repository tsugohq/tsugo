import type { Dep } from '@tsugo/core/runtime/deps'
import type { Errors, Input, Schema } from '@tsugo/core/runtime/input'
import type { Context, Load } from '@tsugo/core/runtime/types'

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

type Runner<M, Method extends string> = M extends Record<Method, infer F> ? F : Method extends 'POST' ? Property<M, 'default'> : never

type SchemaOf<M, Method extends string> = Property<M, 'schema'> extends infer S ? (S extends Schema ? S : S extends Record<Method, infer One extends Schema> ? One : undefined) : undefined

/** JSON changes a Date to text, and drops functions. */
export type Json<T> = T extends { toJSON(): infer J } ? J : T extends string | number | boolean | null | undefined ? T : T extends ReadonlyArray<infer U> ? Array<Json<U>> : T extends object ? { [K in keyof T]: Json<T[K]> } : never

type Output<F> = F extends (...args: never[]) => infer R ? Json<Exclude<Awaited<R>, Response | void>> : never

/** What the browser sends to an action, and what it receives. */
export type Call<M, Method extends string> = {
  input: SchemaOf<M, Method> extends infer S ? (S extends Schema ? NonNullable<S['~standard']['types']>['input'] : undefined) : undefined
  output: Output<Runner<M, Method>>
}

type Values<Files extends readonly unknown[]> = Provided<Files>

export type LoadOf<M> = M extends { load: infer F } ? F : () => void

export type RunOf<M, Method extends string> = Runner<M, Method>

export type HooksOf<M> = M extends { before: infer List } ? List : []

export type LoadCheck<Files extends readonly unknown[]> = (ctx: Load & Values<Files> & { options: never }) => unknown

export type ActionCheck<Files extends readonly unknown[], M, Method extends string> = (ctx: Context & Values<Files> & { input: Input<SchemaOf<M, Method>> }) => unknown

/** Go receives JSON, so a Date is text. It can use the values of the hooks, and these three of the context. */
export type GoCheck<Files extends readonly unknown[], Params> = (ctx: Json<Values<Files> & Pick<Context, 'settings' | 'url'> & { params: Params }>) => unknown

export type HooksCheck<Files extends readonly unknown[]> = ReadonlyArray<(ctx: Context & Values<Files> & { errors: Errors }) => unknown>

export type { Dep }
