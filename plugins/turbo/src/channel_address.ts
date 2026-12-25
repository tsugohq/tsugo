/** app/channels has these addresses. Only <turbo-channel> uses them. */
export const FOLDER = 'channels'

export const addressOf = (name: string) => `/_${FOLDER}/${name.replace(/^\/+/, '')}`
