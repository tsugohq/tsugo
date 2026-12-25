import { routes } from '@tsugo/core'

export default routes(({ post }) => {
  post('/hello', 'hello')
  post('/messages', 'messages/create')
})
