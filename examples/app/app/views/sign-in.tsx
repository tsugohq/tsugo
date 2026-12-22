import type { Load, Page } from '@tsugo/core'

import { AccountForm } from '@/lib/account_form'

export function load({ errors }: Load) {
  return { errors }
}

export default function SignInPage({ errors }: Page<typeof load>) {
  return (
    <AccountForm title="Sign in" action="/sign-in" button="Sign in" errors={errors}>
      No account? <a href="/sign-up">Make one</a>
    </AccountForm>
  )
}
