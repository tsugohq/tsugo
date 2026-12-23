import { routes } from '@tsugo/core'

export default routes(({ post }) => {
  post('/sign-up', 'sign-up')
  post('/sign-in', 'sign-in')
  post('/sign-out', 'sign-out')

  post('/notes', 'notes/create')
  post('/notes/:id/delete', 'notes/delete')
})
