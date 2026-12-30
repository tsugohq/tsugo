import type { Files } from '@test/app'
import { LIVE } from '@test/live'

/** A dashboard with boxes. The hooks of the chat protect it, and each person has a different name. */
export const BOARD: Files = {
  ...LIVE,

  'config/routes.ts': `
    import { routes } from '@tsugo/core'
    export default routes(({ post, patch, destroy }) => {
      post('/enter', 'enter'); post('/leave', 'leave')
      post('/chat', 'chat/create'); post('/chat/many', 'chat/many'); post('/chat/again', 'chat/again')
      post('/orders', 'orders/create'); post('/pay', 'pay'); post('/notes', 'notes/create')
      post('/chat/sales', 'chat/sales'); post('/chat/reload', 'chat/reload'); post('/chat/again-sales', 'chat/again_sales')
      patch('/chat/tasks/:id', 'chat/tasks/update'); destroy('/chat/tasks/:id', 'chat/tasks/remove')
    })`,

  'app/board.ts': `
    const all = globalThis as unknown as { board?: { total: number; wait: number; tasks: Record<string, string> } }
    export const board = (all.board ??= { total: 1, wait: 0, tasks: {} })`,

  'app/components/task.tsx': `
    export function Task({ id, text }: { id: string; text: string }) {
      return (
        <turbo-frame id={'task_' + id} refresh="morph">
          <p>{text}</p>
          <a href={'/chat/tasks/' + id}>Edit</a>
          <form method="post" action={'/chat/tasks/' + id}><input type="hidden" name="_method" value="delete" /><button>Remove</button></form>
        </turbo-frame>
      )
    }`,

  'app/views/chat/board.tsx': `
    import type { Load, Page } from '@tsugo/core'
    import Star from '@/components/star'
    import { Task } from '@/components/task'
    import { board } from '@/board'
    export const load = ({ flash }: Load<'/chat'>) => ({ notice: flash.notice, tasks: Object.entries(board.tasks) })
    export default function Board({ notice, tasks }: Page<typeof load>) {
      return (
        <main>
          <title>Board</title>
          <turbo-channel name="chat" />
          <p id="notice">{notice}</p>
          <input id="other" />
          <div id="page"><Star text="page" /></div>
          <turbo-frame id="sales" src="/chat/sales" refresh="morph">Loading</turbo-frame>
          <turbo-frame id="wrong"><a href="/enter?wrong">Wrong</a></turbo-frame>
          <div id="tasks">{tasks.map(([id, text]) => <Task key={id} id={id} text={text} />)}</div>
          <div className="tall" />
          <turbo-frame id="below" src="/chat/below" loading="lazy" refresh="morph">Loading</turbo-frame>
        </main>
      )
    }`,

  'app/views/chat/sales.tsx': `
    import type { Load, Page } from '@tsugo/core'
    import Star from '@/components/star'
    import { board } from '@/board'
    export const load = async ({ team }: Load<'/chat'>) => { await Bun.sleep(board.wait); return { team, total: board.total } }
    export default ({ team, total }: Page<typeof load>) => <turbo-frame id="sales"><b>{team} {total}</b><Star text="sales" /><form id="again" method="post" action="/chat/again-sales"><button>Again</button></form></turbo-frame>`,

  'app/views/chat/below.tsx': `
    import { board } from '@/board'
    export default () => <turbo-frame id="below"><b>below {board.total}</b></turbo-frame>`,

  'app/views/chat/tasks/[id].tsx': `
    import type { Load, Page } from '@tsugo/core'
    import { board } from '@/board'
    export const load = ({ params }: Load) => ({ id: params.id!, text: board.tasks[params.id!] })
    export default ({ id, text }: Page<typeof load>) => (
      <turbo-frame id={'task_' + id}>
        <form method="post" action={'/chat/tasks/' + id}><input type="hidden" name="_method" value="patch" /><input name="text" defaultValue={text} /><button>Save</button></form>
      </turbo-frame>
    )`,

  'app/actions/chat/tasks/update.ts': `
    import { type Action, redirect } from '@tsugo/core'
    import { z } from 'zod'
    import { board } from '@/board'
    export const schema = z.object({ text: z.string() })
    export default ({ params, input }: Action<typeof schema>) => { board.tasks[params.id!] = input.text; return redirect('/chat/board', 303) }`,

  'app/actions/chat/tasks/remove.ts': `
    import { type Action, redirect } from '@tsugo/core'
    import { board } from '@/board'
    export default ({ params, flash }: Action) => { delete board.tasks[params.id!]; flash.notice('Removed'); return redirect('/chat/board', 303) }`,

  'app/actions/chat/sales.tsx': `
    import type { Action } from '@tsugo/core'
    import { Turbo } from '@tsugo/plugins/turbo'
    export default ({ team }: Action<undefined, '/chat'>) => Turbo.broadcast('team:' + team,
      <turbo-stream action="replace" method="morph" target="sales"><template><turbo-frame id="sales" src="/chat/sales" refresh="morph" /></template></turbo-stream>)`,

  'app/actions/chat/again_sales.ts': `
    import { redirect } from '@tsugo/core'
    export default () => redirect('/chat/board', 303)`,

  'app/actions/chat/reload.tsx': `
    import type { Action } from '@tsugo/core'
    import { Turbo } from '@tsugo/plugins/turbo'
    export default ({ team }: Action<undefined, '/chat'>) => Turbo.broadcast('team:' + team, <turbo-stream action="refresh" />)`,
}
