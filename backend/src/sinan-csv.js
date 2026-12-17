export function parseSinanDate(value) {
  if (value == null || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  const raw = String(value).trim()
  if (!raw) return null

  let match = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
  if (match) {
    const date = new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])))
    return date.getUTCDate() === Number(match[1]) ? date : null
  }
  match = raw.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (match) return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? null : date
}

export function parseSinanCsv(text, onRow) {
  const source = String(text || '').replace(/^\uFEFF/, '')
  const firstLine = source.slice(0, source.search(/[\r\n]/) < 0 ? source.length : source.search(/[\r\n]/))
  const delimiter = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ','
  let headers = null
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
      headers = row.map(value => value.trim().replace(/^\uFEFF/, '').toUpperCase())
    } else if (row.some(value => value !== '')) {
      const record = {}
      for (let index = 0; index < headers.length; index++) record[headers[index]] = row[index] ?? ''
      onRow(record)
      count += 1
    }
    row = []
  }

  for (let index = 0; index < source.length; index++) {
    const character = source[index]
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') {
        field += '"'
        index += 1
      } else if (character === '"') {
        quoted = false
      } else {
        field += character
      }
    } else if (character === '"' && field.length === 0) {
      quoted = true
    } else if (character === delimiter) {
      finishField()
    } else if (character === '\n' || character === '\r') {
      finishRow()
      if (character === '\r' && source[index + 1] === '\n') index += 1
    } else {
      field += character
    }
  }
  if (field.length || row.length) finishRow()
  return count
}
