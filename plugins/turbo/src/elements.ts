import type { HTMLAttributes, ReactNode, Ref } from 'react'

type Attributes = HTMLAttributes<HTMLElement> & { ref?: Ref<HTMLElement> }

/** https://turbo.hotwired.dev/reference/frames */
type Frame = Attributes & {
  id: string
  src?: string
  loading?: 'eager' | 'lazy'
  target?: string
  refresh?: 'morph'
  recurse?: string
  disabled?: boolean
  autoscroll?: boolean
}

type StreamAction = 'append' | 'prepend' | 'replace' | 'update' | 'remove' | 'before' | 'after' | 'refresh'

/** https://turbo.hotwired.dev/reference/streams */
type Stream = {
  /** An app can add its own actions to StreamActions, so another text is correct too. */
  'action': StreamAction | (string & {})

  /** The id of one element. */
  'target'?: string

  /** A CSS selector for one or more elements. */
  'targets'?: string
  'method'?: 'morph' | 'replace'
  'scroll'?: 'preserve' | 'reset'
  'request-id'?: string

  /** The new HTML, in a <template>. */
  'children'?: ReactNode
}

/** Listens to a function in app/channels: app/channels/rooms/[id].ts is name="rooms/7". It has the attribute "connected" while it listens. */
type ChannelTag = Attributes & { name: string }

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'turbo-frame': Frame
      'turbo-stream': Stream
      'turbo-channel': ChannelTag
    }
  }
}
