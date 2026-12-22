import type { Layout } from '@tsugo/core'

import { SiteHeader } from '@/components/site_header'

export default function BlogLayout({ children }: Layout) {
  return (
    <>
      <SiteHeader />

      {children}
    </>
  )
}
