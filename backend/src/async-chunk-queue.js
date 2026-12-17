export function createAsyncChunkQueue() {
  const values = []
  const waiters = []
  let closed = false
  let failure = null

  return {
    push(value) {
      if (closed) return false
      const waiter = waiters.shift()
      if (waiter) waiter.resolve({ value, done: false })
      else values.push(value)
      return true
    },
    close(error = null) {
      if (closed) return
      closed = true
      failure = error
      while (waiters.length && values.length === 0) {
        const waiter = waiters.shift()
        if (failure) waiter.reject(failure)
        else waiter.resolve({ value: undefined, done: true })
      }
    },
    [Symbol.asyncIterator]() {
      return {
        next() {
          if (values.length) return Promise.resolve({ value: values.shift(), done: false })
          if (closed) {
            if (failure) return Promise.reject(failure)
            return Promise.resolve({ value: undefined, done: true })
          }
          return new Promise((resolve, reject) => waiters.push({ resolve, reject }))
        }
      }
    }
  }
}
