import { findUser } from '@tsugo/clowk'
import type { Load, Page } from 'tsugo'

export async function load(ctx: Load) {
  return { name: (await findUser(ctx))?.name ?? 'visitor', error: ctx.errors.signIn?.[0] }
}

export default function HomePage({ name, error }: Page<typeof load>) {
  return <p>{`Hello ${name}. ${error ?? ''}`}</p>
}
