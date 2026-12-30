import type { ReactNode } from 'react'

import { Icon } from '@tsugo/plugins/docs/icon'

export function Cards({ children }: { children: ReactNode }) {
  return <div className="docs-cards">{children}</div>
}

type CardProps = { title: string; href: string; icon?: Parameters<typeof Icon>[0]['name']; children?: ReactNode }

export function Card({ title, href, icon, children }: CardProps) {
  return (
    <a className="docs-card" href={href}>
      {icon && <Icon name={icon} />}

      <strong>{title}</strong>

      <span>{children}</span>
    </a>
  )
}
