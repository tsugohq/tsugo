import { AsyncLocalStorage } from 'node:async_hooks'

const requests = new AsyncLocalStorage<Request>()

/** The request that a person made. An action that calls another action continues the same one. Outside a request there is none. */
export const personRequest = () => requests.getStore()

export const withPerson = <T>(request: Request, run: () => T): T => requests.run(personRequest() ?? request, run)

/** Goes back later to the request of now, for example when the Go program calls. */
export const keepPerson = (): (<T>(run: () => T) => T) => AsyncLocalStorage.snapshot()
