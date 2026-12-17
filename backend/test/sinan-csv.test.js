import test from 'node:test'
import assert from 'node:assert/strict'
import { parseSinanCsv, parseSinanDate } from '../src/sinan-csv.js'

test('interpreta CSV SINAN separado por ponto e vírgula e campos entre aspas', () => {
  const rows = []
  const count = parseSinanCsv('\uFEFFTP_NOT;SG_UF;OBS\r\n2;29;"texto; com separador"\r\n1;35;"linha 1\nlinha 2"\r\n', row => rows.push(row))
  assert.equal(count, 2)
  assert.equal(rows[0].TP_NOT, '2')
  assert.equal(rows[0].OBS, 'texto; com separador')
  assert.equal(rows[1].OBS, 'linha 1\nlinha 2')
})

test('interpreta CSV SINAN separado por vírgula e aspas escapadas', () => {
  const rows = []
  const count = parseSinanCsv('SG_UF,OBS\n29,"texto ""com aspas"""\n', row => rows.push(row))
  assert.equal(count, 1)
  assert.equal(rows[0].OBS, 'texto "com aspas"')
})

test('normaliza datas brasileiras e ISO para o ano epidemiológico', () => {
  assert.equal(parseSinanDate('31/12/2010').toISOString(), '2010-12-31T00:00:00.000Z')
  assert.equal(parseSinanDate('2010-01-02').toISOString(), '2010-01-02T00:00:00.000Z')
  assert.equal(parseSinanDate('20100103').toISOString(), '2010-01-03T00:00:00.000Z')
  assert.equal(parseSinanDate('data inválida'), null)
})

test('interpreta CSV em blocos divididos no meio de campos, aspas e quebras de linha', async () => {
  const { createSinanCsvParser } = await import('../src/sinan-csv.js')
  const rows = []
  const parser = createSinanCsvParser(row => rows.push(row))
  for (const chunk of ['\\uFEFFTP_NOT;SG_UF;OBS\\r', '\\n2;29;"texto; ', 'com "com aspas" e\\n', 'continuação"\\r\\n1;35;fim']) {
    parser.push(chunk)
  }
  parser.finish()
  assert.equal(parser.count, 2)
  assert.equal(rows[0].TP_NOT, '2')
  assert.equal(rows[0].OBS, 'texto; com "com aspas" e\\ncontinuação')
  assert.equal(rows[1].SG_UF, '35')
})
