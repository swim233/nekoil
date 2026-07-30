export interface EchoResponse {
  echo?: number
}

export type RequestFunction<Params, Response> = (
  action: string,
  params: Params,
) => Promise<Response>

export interface RequestTarget<Params, Response> {
  _request?: RequestFunction<Params, Response>
}

interface PendingRequest<Response> {
  resolve: (response: Response) => void
  reject: (error: Error) => void
  timeout: NodeJS.Timeout
}

export interface RequestChannel<Response> {
  resolve(response: Response): boolean
  close(error: Error): void
}

let counter = 0

export function installRequestChannel<Params, Response extends EchoResponse>(
  target: RequestTarget<Params, Response>,
  send: (data: { action: string; params: Params; echo: number }) => void,
  responseTimeout: number | undefined,
  createTimeoutError: (params: Params, action: string) => Error,
): RequestChannel<Response> {
  const pending = new Map<number, PendingRequest<Response>>()
  let closedError: Error | undefined

  const request: RequestFunction<Params, Response> = (action, params) => {
    if (closedError) return Promise.reject(closedError)

    const data = { action, params, echo: ++counter }
    return new Promise<Response>((resolve, reject) => {
      const timeout = setTimeout(() => {
        if (!pending.delete(data.echo)) return
        reject(createTimeoutError(params, action))
      }, responseTimeout)
      pending.set(data.echo, { resolve, reject, timeout })
      try {
        send(data)
      } catch (error) {
        pending.delete(data.echo)
        clearTimeout(timeout)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  target._request = request
  return {
    resolve(response) {
      if (typeof response.echo !== 'number') return false
      const listener = pending.get(response.echo)
      if (!listener) return false

      pending.delete(response.echo)
      clearTimeout(listener.timeout)
      listener.resolve(response)
      return true
    },
    close(error) {
      closedError = error
      if (target._request === request) delete target._request

      for (const listener of pending.values()) {
        clearTimeout(listener.timeout)
        listener.reject(error)
      }
      pending.clear()
    },
  }
}
