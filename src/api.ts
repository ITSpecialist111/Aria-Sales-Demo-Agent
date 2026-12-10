import { z } from 'zod'

let session: Promise<string> | undefined
export const errorText = (error: unknown) => error instanceof Error ? error.message : 'Unexpected operation failure.'

async function responseData(response: Response): Promise<unknown> {
  const data: unknown = await response.json()
  if (!response.ok) {
    const error = z.object({ error: z.string() }).safeParse(data)
    throw new Error(error.success ? error.data.error : `Request failed (HTTP ${response.status}).`)
  }
  return data
}

export async function api<T>(path: string, schema: z.ZodType<T>, body?: unknown, signal?: AbortSignal): Promise<T> {
  const sendOnce = async () => {
    session ??= fetch('/api/session').then(responseData).then(data => z.object({ csrf: z.string() }).parse(data).csrf)
      .catch(error => { session = undefined; throw error })
    const csrf = await session
    return fetch(`/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json', 'X-Aria-CSRF': csrf },
      body: body === undefined ? undefined : JSON.stringify(body), signal,
    })
  }
  let response = await sendOnce()
  if (response.status === 401) {
    session = undefined
    response = await sendOnce()
  }
  return schema.parse(await responseData(response))
}

export function download(name: string, text: string, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
