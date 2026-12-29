import type { Api, ApiMethod, Bridge } from '../shared/types.ts'

declare global {
  interface Window { hue: Bridge }
}

type Remote = { [M in ApiMethod]: (...args: Parameters<Api[M]>) => Promise<Awaited<ReturnType<Api[M]>>> }

export const api = new Proxy({} as Remote, {
  get: (_, method: ApiMethod) => (...args: Parameters<Api[ApiMethod]>) => window.hue.call(method, ...args),
})
