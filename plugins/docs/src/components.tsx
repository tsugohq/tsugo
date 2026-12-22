import { Children, type ComponentProps, isValidElement, type ReactElement, type ReactNode, useId } from 'react'

import CopyButton from '@tsugo/docs/copy.client'
import { Icon } from '@tsugo/docs/icon'

export { Icon } from '@tsugo/docs/icon'

/** A code block, with a button to copy it. */
export function pre(props: ComponentProps<'pre'>) {
  return (
    <div className="docs-code">
      <pre {...props} />

      <CopyButton />
    </div>
  )
}

/** A table that scrolls on a small screen. */
export function table(props: ComponentProps<'table'>) {
  return (
    <div className="docs-table">
      <table {...props} />
    </div>
  )
}

type CalloutProps = { type?: 'info' | 'warning' | 'danger'; title?: string; children: ReactNode }

export function Callout({ type = 'info', title, children }: CalloutProps) {
  return (
    <aside className="docs-callout" data-type={type}>
      {title && <strong>{title}</strong>}

      {children}
    </aside>
  )
}

export function Steps({ children }: { children: ReactNode }) {
  return <div className="docs-steps">{children}</div>
}

export function Cards({ children }: { children: ReactNode }) {
  return <div className="docs-cards">{children}</div>
}

export function Card({ title, href, icon, children }: { title: string; href: string; icon?: Parameters<typeof Icon>[0]['name']; children?: ReactNode }) {
  return (
    <a className="docs-card" href={href}>
      {icon && <Icon name={icon} />}

      <strong>{title}</strong>

      <span>{children}</span>
    </a>
  )
}

type TabProps = { label: string; children: ReactNode }

export function Tab({ children }: TabProps) {
  return children
}

/** Tabs without JavaScript: each one is a radio button, and CSS shows the text of the selected one. */
export function Tabs({ children }: { children: ReactNode }) {
  const name = useId()
  const tabs = Children.toArray(children).filter((child): child is ReactElement<TabProps> => isValidElement(child) && child.type === Tab)

  return (
    <div className="docs-tabs">
      {tabs.map((tab, i) => <TabPart key={tab.props.label} name={name} id={`${name}${i}`} first={i === 0} tab={tab} />)}
    </div>
  )
}

function TabPart({ name, id, first, tab }: { name: string; id: string; first: boolean; tab: ReactElement<TabProps> }) {
  return (
    <>
      <input type="radio" name={name} id={id} defaultChecked={first} />

      <label htmlFor={id}>{tab.props.label}</label>

      <div>{tab}</div>
    </>
  )
}
