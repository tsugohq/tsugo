import type { Files } from '@test/app'

/** A chat for each team. The session has the team of the person. */
export const LIVE: Files = {
  'config/routes.ts': `
    import { routes } from '@tsugo/core'
    export default routes(({ post }) => {
      post('/enter', 'enter'); post('/leave', 'leave')
      post('/chat', 'chat/create'); post('/chat/many', 'chat/many'); post('/chat/again', 'chat/again')
      post('/orders', 'orders/create'); post('/pay', 'pay'); post('/notes', 'notes/create')
    })`,

  'app/actions/notes/update.ts': 'export default () => ({ old: true })',

  'app/session.d.ts': 'declare namespace Tsugo { interface Session { team: string } }',

  'app/hooks/chat.ts': `
    import { type Context, redirect } from '@tsugo/core'
    const signedIn = ({ session }: Context) => {
      const team = session.get('team')
      return team ? { team } : redirect('/enter')
    }
    export const before = [{ action: signedIn }]`,

  'app/channels/chat/index.ts': `
    import type { Channel } from '@tsugo/plugins/turbo'
    export default ({ team }: Channel<'/chat'>) => 'team:' + team`,

  'app/channels/rooms/[id].ts': `
    import { notFound } from '@tsugo/core'
    import type { Channel } from '@tsugo/plugins/turbo'
    export default ({ params }: Channel) => params.id === '7' ? 'room:7' : notFound()`,

  'app/channels/empty.ts': 'export default () => undefined',

  'app/chat.ts': `
    const all = globalThis as unknown as { chat?: Record<string, string[]> }
    export const chat = (all.chat ??= {})
    export const of = (team: string) => (chat[team] ??= [])`,

  'app/components/message.tsx': `
    import Star from '@/components/star'
    export function Message({ id, text }: { id: number; text: string }) {
      return <li id={'message_' + id}>{text} <Star text={text} /></li>
    }`,

  'app/components/slow.tsx': `
    export async function Slow({ time, text }: { time: number; text: string }) {
      await Bun.sleep(time)
      return <>{text}</>
    }`,

  'app/views/enter.tsx': 'export default () => <main><title>Enter</title><h1>Enter</h1></main>',

  'app/views/chat/index.tsx': `
    import type { Load, Page } from '@tsugo/core'
    import { Message } from '@/components/message'
    import { of } from '@/chat'
    export const load = async ({ team }: Load<'/chat'>) => {
      const messages = [...of(team)]
      await Bun.sleep(messages.length > 50 ? 400 : 0)
      return { messages }
    }
    export default function Chat({ messages }: Page<typeof load>) {
      return (
        <main>
          <title>Chat</title>
          <turbo-channel name="chat" />
          <input id="other" />
          <ul id="messages">{messages.map((text, id) => <Message key={id} id={id} text={text} />)}</ul>
          <form id="new" method="post" action="/chat"><input name="text" /><button>Send</button></form>
          <form id="leave" method="post" action="/leave"><button>Leave</button></form>
        </main>
      )
    }`,

  'app/actions/enter.ts': `
    import { type Action, redirect } from '@tsugo/core'
    import { z } from 'zod'
    export const schema = z.object({ team: z.string() })
    export default ({ session, input }: Action<typeof schema>) => { session.set('team', input.team); return redirect('/chat', 303) }`,

  'app/actions/leave.ts': `
    import { type Action, redirect } from '@tsugo/core'
    export default ({ session }: Action) => { session.clear(); return redirect('/enter', 303) }`,

  'app/actions/chat/create.tsx': `
    import type { Action } from '@tsugo/core'
    import { Turbo } from '@tsugo/plugins/turbo'
    import { z } from 'zod'
    import { Message } from '@/components/message'
    import { of } from '@/chat'
    export const schema = z.object({ text: z.string() })
    export default function create({ team, input }: Action<typeof schema, '/chat'>) {
      const id = of(team).push(input.text) - 1
      Turbo.broadcast('team:' + team, <turbo-stream action="append" target="messages"><template><Message id={id} text={input.text} /></template></turbo-stream>)
      return <turbo-stream action="replace" target="new"><template><form id="new" method="post" action="/chat"><input name="text" /><button>Send</button></form></template></turbo-stream>
    }`,

  'app/actions/chat/many.tsx': `
    import type { Action } from '@tsugo/core'
    import { Turbo } from '@tsugo/plugins/turbo'
    import { of } from '@/chat'
    export default async function many({ team }: Action<undefined, '/chat'>) {
      for (let i = 0; i < 100; i++) {
        of(team).push('many ' + i)
        Turbo.broadcast('team:' + team, <turbo-stream action="refresh" />)
        await Bun.sleep(8)
      }
    }`,

  'app/actions/chat/again.tsx': `
    import type { Action } from '@tsugo/core'
    import { Turbo } from '@tsugo/plugins/turbo'
    import { Slow } from '@/components/slow'
    const Broken = (): never => { throw new Error('broken component') }
    export default async function again({ http, team }: Action<undefined, '/chat'>) {
      const send = (tag: React.ReactElement) => Turbo.broadcast('team:' + team, tag)
      send(<turbo-stream action="update" target="a"><template><Slow time={30} text="first" /></template></turbo-stream>)
      send(<turbo-stream action="update" target="a"><template><Broken /></template></turbo-stream>)
      send(<><turbo-stream action="update" target="a"><template>second</template></turbo-stream><turbo-stream action="refresh" /></>)
      await http.post('/chat', { body: { text: 'from an action' } })
    }`,
}
