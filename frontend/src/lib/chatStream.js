import { apiUrl, clearToken, getToken } from './auth'

export async function streamChat({
  payload,
  onMeta,
  onToken,
  onDone,
  onError,
  signal,
}) {
  const token = getToken()
  const headers = { 'Content-Type': 'application/json' }
  if (token) {
    headers.Authorization = `Bearer ${token}`
  }

  const response = await fetch(apiUrl('/api/chat/stream'), {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  })

  if (response.status === 401 && token) {
    clearToken()
    window.dispatchEvent(new Event('brainspace:unauthorized'))
    throw new Error('Session expired. Please sign in again.')
  }

  if (!response.ok) {
    const raw = await response.text()
    let detail = `Request failed (HTTP ${response.status}).`
    try {
      const parsed = JSON.parse(raw)
      if (parsed?.detail) detail = parsed.detail
    } catch {
      if (raw) detail = raw
    }
    throw new Error(detail)
  }

  if (!response.body) {
    throw new Error('Streaming responses are not supported in this browser.')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let finished = false
  let failed = false

  const processBlock = (rawBlock) => {
    const block = rawBlock.trim()
    if (!block) return

    let eventName = 'message'
    const dataLines = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart())
      }
    }
    if (!dataLines.length) return

    let parsed
    try {
      parsed = JSON.parse(dataLines.join('\n'))
    } catch {
      return
    }

    if (eventName === 'meta') {
      onMeta?.(parsed)
    } else if (eventName === 'token') {
      onToken?.(parsed.text || '')
    } else if (eventName === 'done') {
      finished = true
      onDone?.(parsed)
    } else if (eventName === 'error') {
      failed = true
      const message = parsed.detail || 'Streaming error occurred.'
      onError?.(message)
      throw new Error(message)
    }
  }

  while (true) {
    const { value, done } = await reader.read()
    if (done) break

    buffer = (buffer + decoder.decode(value, { stream: true })).replace(
      /\r\n/g,
      '\n'
    )
    const blocks = buffer.split('\n\n')
    buffer = blocks.pop() || ''

    for (const block of blocks) {
      processBlock(block)
    }
  }

  buffer = (buffer + decoder.decode()).replace(/\r\n/g, '\n')
  if (buffer.trim()) {
    processBlock(buffer)
  }

  if (!finished && !failed) {
    throw new Error('Chat stream ended before completion.')
  }
}
