/** app/channels has these addresses. Only <turbo-channel> uses them. */
export const FOLDER = 'channels'

/** The WebSocket of the tab. */
export const SOCKET = `/_${FOLDER}`

export const addressOf = (name: string) => `${SOCKET}/${name.replace(/^\/+/, '')}`
