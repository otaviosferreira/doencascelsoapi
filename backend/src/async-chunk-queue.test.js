import test from 'node:test'
import assert from 'node:assert/strict'
import { createAsyncChunkQueue } from './async-chunk-queue.js'

test('delivers queued chunks in insertion order', async () => {
  const queue = createAsyncChunkQueue()
  queue.push('first')
  queue.push('second')
  queue.close()
  const received = []
  for await (const chunk of queue) received.push(chunk)
  assert.deepEqual(received, ['first', 'second'])
})

test('wakes a waiting consumer when a chunk arrives', async () => {
  const queue = createAsyncChunkQueue()
  const iterator = queue[Symbol.asyncIterator]()
  const pending = iterator.next()
  queue.push('chunk')
  assert.deepEqual(await pending, { value: 'chunk', done: false })
  queue.close()
  assert.deepEqual(await iterator.next(), { value: undefined, done: true })
})

test('propagates a producer error after already queued chunks', async () => {
  const queue = createAsyncChunkQueue()
  queue.push('before-error')
  queue.close(new Error('stream failed'))
  const iterator = queue[Symbol.asyncIterator]()
  assert.deepEqual(await iterator.next(), { value: 'before-error', done: false })
  await assert.rejects(iterator.next(), /stream failed/)
})

test('ignores chunks pushed after close', () => {
  const queue = createAsyncChunkQueue()
  queue.close()
  assert.equal(queue.push('late'), false)
})
