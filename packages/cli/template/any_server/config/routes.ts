import { routes } from '@tsugo/core'

export default routes(({ get, post }) => {
  get('/up', 'up')

  post('/hello', 'hello')
  post('/messages', 'messages/create')
})
