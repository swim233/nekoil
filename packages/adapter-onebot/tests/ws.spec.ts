import {
  installRequestChannel,
  RequestChannel,
  RequestFunction,
  RequestTarget,
} from '../src/request-channel'

type RequestParams = Record<string, unknown>

interface Response {
  status: string
  retcode: number
  data: unknown
  echo?: number
}

interface RequestPayload {
  action: string
  params: RequestParams
  echo: number
}

class FakeSocket {
  readonly sent: RequestPayload[] = []

  constructor(private readonly sendError?: unknown) {}

  send(data: RequestPayload) {
    if (this.sendError !== undefined) throw this.sendError
    this.sent.push(data)
  }
}

class TestTimeoutError extends Error {}

function getRequest(
  target: RequestTarget<RequestParams, Response>,
): RequestFunction<RequestParams, Response> {
  const request = target._request
  if (!request) throw new Error('request channel is not installed')
  return request
}

function connect(
  socket: FakeSocket,
  target: RequestTarget<RequestParams, Response>,
  responseTimeout = 1_000,
): RequestChannel<Response> {
  return installRequestChannel(
    target,
    (data) => {
      socket.send(data)
    },
    responseTimeout,
    () => new TestTimeoutError('request timed out'),
  )
}

describe('OneBot WebSocket request lifecycle', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  test('an old close leaves the newer request channel usable', async () => {
    const target: RequestTarget<RequestParams, Response> = {}
    const oldSocket = new FakeSocket()
    const oldChannel = connect(oldSocket, target)
    const oldRequest = getRequest(target)
    const oldPending = oldRequest('get_status', { connection: 'old' })
    const oldRejection = expect(oldPending).rejects.toThrow(
      'OneBot WebSocket connection closed',
    )

    const newSocket = new FakeSocket()
    const newChannel = connect(newSocket, target)
    const newRequest = getRequest(target)

    oldChannel.close(new Error('OneBot WebSocket connection closed'))

    await oldRejection
    expect(target._request).toBe(newRequest)

    const newPending = newRequest('get_status', { connection: 'new' })
    const response: Response = {
      status: 'ok',
      retcode: 0,
      data: { connection: 'new' },
      echo: newSocket.sent[0].echo,
    }
    newChannel.resolve(response)

    await expect(newPending).resolves.toEqual(response)
    expect(jest.getTimerCount()).toBe(0)
  })

  test('closing the current connection removes its request channel', () => {
    const target: RequestTarget<RequestParams, Response> = {}
    const channel = connect(new FakeSocket(), target)

    expect(target._request).toBeDefined()
    channel.close(new Error('OneBot WebSocket connection closed'))

    expect(target._request).toBeUndefined()
  })

  test('close immediately rejects pending calls and cancels their timers', async () => {
    const target: RequestTarget<RequestParams, Response> = {}
    const channel = connect(new FakeSocket(), target, 250)
    const pending = getRequest(target)('get_status', {})
    const rejection = expect(pending).rejects.toThrow(
      'OneBot WebSocket connection closed',
    )
    expect(jest.getTimerCount()).toBe(1)

    channel.close(new Error('OneBot WebSocket connection closed'))

    await rejection
    expect(jest.getTimerCount()).toBe(0)
    jest.advanceTimersByTime(250)
    expect(jest.getTimerCount()).toBe(0)
  })

  test('a synchronous send failure rejects and clears its timeout', async () => {
    const target: RequestTarget<RequestParams, Response> = {}
    const socket = new FakeSocket('socket send failed')
    connect(socket, target, 250)

    const pending = getRequest(target)('get_status', {})

    await expect(pending).rejects.toEqual(new Error('socket send failed'))
    expect(socket.sent).toHaveLength(0)
    expect(jest.getTimerCount()).toBe(0)
    jest.advanceTimersByTime(250)
    expect(jest.getTimerCount()).toBe(0)
  })

  test('a response resolves its request and clears the timeout', async () => {
    const target: RequestTarget<RequestParams, Response> = {}
    const socket = new FakeSocket()
    const channel = connect(socket, target, 250)
    const pending = getRequest(target)('get_status', {})
    const response: Response = {
      status: 'ok',
      retcode: 0,
      data: { online: true },
      echo: socket.sent[0].echo,
    }
    expect(jest.getTimerCount()).toBe(1)

    channel.resolve(response)

    await expect(pending).resolves.toEqual(response)
    expect(jest.getTimerCount()).toBe(0)
  })

  test('a timeout removes its request before rejecting', async () => {
    const target: RequestTarget<RequestParams, Response> = {}
    const socket = new FakeSocket()
    const channel = connect(socket, target, 250)
    const pending = getRequest(target)('get_status', {})
    const echo = socket.sent[0].echo
    const rejection = expect(pending).rejects.toBeInstanceOf(TestTimeoutError)

    jest.advanceTimersByTime(250)

    await rejection
    expect(jest.getTimerCount()).toBe(0)
    expect(
      channel.resolve({ status: 'ok', retcode: 0, data: null, echo }),
    ).toBe(false)
  })

  test('responses only resolve requests from their own connection', async () => {
    const target: RequestTarget<RequestParams, Response> = {}
    const firstSocket = new FakeSocket()
    const firstChannel = connect(firstSocket, target)
    const firstPending = getRequest(target)('get_status', { socket: 1 })

    const secondSocket = new FakeSocket()
    const secondChannel = connect(secondSocket, target)
    const secondPending = getRequest(target)('get_status', { socket: 2 })

    expect(
      secondChannel.resolve({
        status: 'ok',
        retcode: 0,
        data: { socket: 1 },
        echo: firstSocket.sent[0].echo,
      }),
    ).toBe(false)
    expect(
      firstChannel.resolve({
        status: 'ok',
        retcode: 0,
        data: { socket: 2 },
        echo: secondSocket.sent[0].echo,
      }),
    ).toBe(false)
    expect(jest.getTimerCount()).toBe(2)

    const firstResponse: Response = {
      status: 'ok',
      retcode: 0,
      data: { socket: 1 },
      echo: firstSocket.sent[0].echo,
    }
    const secondResponse: Response = {
      status: 'ok',
      retcode: 0,
      data: { socket: 2 },
      echo: secondSocket.sent[0].echo,
    }
    firstChannel.resolve(firstResponse)
    secondChannel.resolve(secondResponse)

    await expect(firstPending).resolves.toEqual(firstResponse)
    await expect(secondPending).resolves.toEqual(secondResponse)
    expect(jest.getTimerCount()).toBe(0)
  })

  test('increments echo exactly once per request', async () => {
    const target: RequestTarget<RequestParams, Response> = {}
    const socket = new FakeSocket()
    const channel = connect(socket, target)
    const request = getRequest(target)
    const first = request('get_status', { request: 1 })
    const second = request('get_status', { request: 2 })
    const settled = Promise.allSettled([first, second])

    expect(socket.sent[1].echo - socket.sent[0].echo).toBe(1)
    channel.close(new Error('OneBot WebSocket connection closed'))

    await settled
    expect(jest.getTimerCount()).toBe(0)
  })
})
