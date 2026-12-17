export function parseSinanDate(value) {
  if (value == null || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  const raw = String(value).trim()
  if (!raw) return null

  let match = raw.match(/^(\\d{2})\\/(\\d{2})\\/(\\d{4})$/)
  if (match) {
    const date = new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])))
    return date.getUTCDate() === Number(match[1]) ? date : null
  }
  match = raw.match(/^(\\d{4})(\\d{2})(\\d{2})$/)
  if (match) return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date
}

export function createSinanCsvParser(onRow) {
  let buffer = ''
  let headers = null
  let delimiter = null
  let field = ''
  let row = []
  let quoted = false
  let count = 0

  function finishField() {
    row.push(field)
    field = ''
  }

  function finishRow() {
    finishField()
    if (!headers) {
      headers = row.map(value => value.trim().replace(/^\\uFEFF/, '').toUpperCase())
    } else if (row.some(value => value !== '')) {
      const record = {}
      for (let index = 0; index < headers.length; index++) record[headers[index]] = row[index] ?? ''
      onRow(record)
      count += 1
    }
    row = []
  }

  function consume(final) {
    if (delimiter == null) {
      const lineEnd = buffer.search(/[\\r\\n]/)
      if (lineEnd < 0 && !final) return
      const firstLine = lineEnd < 0 ? buffer : buffer.slice(0, lineEnd)
      const normalized = firstLine.replace(/^\\uFEFF/, '')
      delimiter = (normalized.match(/;/g) || []).length > (normalized.match(/,/g) || []).length ? ';' : ','
    }

    let index = 0
    while (index < buffer.length) {
      const character = buffer[index]
      if (quoted) {
        if (character === '"') {
          if (index + 1 < buffer.length) {
            if (buffer[index + 1] === '"') {
              field += '"'
              index += 2
              continue
            }
            quoted = false
          } else if (!final) {
            break
          } else {
            quoted = false
          }
        } else {
          field += character
        }
      } else if (character === '"' && field.length === 0) {
        quoted = true
      } else if (character === delimiter) {
        finishField()
      } else if (character === '\\n' || character === '\\r') {
        finishRow()
      } else {
        field += character
      }
      index += 1
    }
    buffer = buffer.slice(index)

    if (final && (buffer.length || field.length || row.length)) {
      field += buffer
      buffer = ''
      finishRow()
    }
  }

  return {
    push(chunk) {
      buffer += String(chunk || '')
      consume(false)
    },
    finish() {
      consume(true)
    },
    get count() {
      return count
    }
  }
}

export function parseSinanCsv(text, onRow) {
  const parser = createSinanCsvParser(onRow)
  parser.push(String(text || '').replace(/^\\uFEFF/, ''))
  parser.finish()
  return parser.count
}
