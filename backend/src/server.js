import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import { parseSinanCsv, parseSinanDate } from './sinan-csv.js'
import { createAsyncChunkQueue } from './async-chunk-queue.js'
import { checkDatabase, getSinanAggregateCache, isDatabaseConfigured, listRecentQueries, persistIndicatorQuery, saveSinanAggregateCache } from './db.js'

const app = express()
const port = process.env.PORT || 3333
const officialBase = (process.env.MINISTERIO_API_BASE || 'https://apidadosabertos.saude.gov.br/v1').replace(/\/$/, '')
const officialApi = (process.env.MINISTERIO_API_PATH || '').replace(/\/$/, '')

app.use(cors({ origin: process.env.FRONTEND_ORIGIN?.split(',') || true }))
app.use(express.json())

const states = [
  ['AC','Acre'],['AL','Alagoas'],['AP','Amapá'],['AM','Amazonas'],['BA','Bahia'],['CE','Ceará'],['DF','Distrito Federal'],['ES','Espírito Santo'],['GO','Goiás'],['MA','Maranhão'],['MT','Mato Grosso'],['MS','Mato Grosso do Sul'],['MG','Minas Gerais'],['PA','Pará'],['PB','Paraíba'],['PR','Paraná'],['PE','Pernambuco'],['PI','Piauí'],['RJ','Rio de Janeiro'],['RN','Rio Grande do Norte'],['RS','Rio Grande do Sul'],['RO','Rondônia'],['RR','Roraima'],['SC','Santa Catarina'],['SE','Sergipe'],['SP','São Paulo'],['TO','Tocantins']
]

const sourceRoutes = {
  dengue: '/arboviroses/dengue',
  chikungunya: '/arboviroses/chikungunya',
  zika: '/arboviroses/zikavirus',
  'febre-amarela': '/arboviroses/febre-amarela-humanos-primatas-nao-humanos'
}

async function fetchOfficial(path, query = '') {
  const url = officialBase + officialApi + path + query
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(25000) })
  const body = await response.text()
  if (!response.ok) {
    const error = new Error('A fonte oficial respondeu HTTP ' + response.status)
    error.status = response.status
    error.sourceBody = body.slice(0, 1200)
    throw error
  }
  try { return JSON.parse(body) } catch {
    const error = new Error('A fonte oficial não retornou JSON válido.')
    error.sourceBody = body.slice(0, 1200)
    throw error
  }
}

function sourceError(res, error) {
  const status = error.name === 'TimeoutError' ? 504 : (error.status || 502)
  return res.status(status).json({
    status: 'source_unavailable',
    message: error.name === 'TimeoutError' ? 'A fonte oficial excedeu o tempo limite.' : error.message,
    source: officialBase,
    detail: error.sourceBody || null,
    cause: error.cause?.code || error.cause?.message || null
  })
}

app.get('/api/health', (_req, res) => {
  // Health check do Render deve confirmar que o processo HTTP está vivo.
  // A conectividade do PostgreSQL é verificada sob demanda, fora deste endpoint,
  // para que lentidão do banco não provoque reinícios do serviço.
  res.status(200).json({
    status: 'ok',
    service: 'Saúde em Dados API',
    database: { configured: isDatabaseConfigured(), connected: null, check: 'not_run' },
    sources: { ministerio: officialBase, ibge: 'https://servicodados.ibge.gov.br/api/v1/localidades' },
    timestamp: new Date().toISOString()
  })
})

app.get('/api/history', async (req, res) => {
  if (!isDatabaseConfigured()) return res.status(503).json({ status: 'database_not_configured', message: 'O histórico persistente não está configurado.' })
  try {
    const data = await listRecentQueries(req.query.limit)
    res.json({ status: 'ok', count: data.length, data })
  } catch (error) {
    res.status(503).json({ status: 'database_unavailable', message: 'Não foi possível consultar o histórico no banco de dados.', detail: error.code || 'DATABASE_QUERY_FAILED' })
  }
})

app.get('/api/territories/states', (_req, res) => res.json({ data: states.map(([uf, name]) => ({ uf, name })) }))

const ibgeStateCodes = {
  RO:'11', AC:'12', AM:'13', RR:'14', PA:'15', AP:'16', TO:'17',
  MA:'21', PI:'22', CE:'23', RN:'24', PB:'25', PE:'26', AL:'27', SE:'28', BA:'29',
  MG:'31', ES:'32', RJ:'33', SP:'35', PR:'41', SC:'42', RS:'43',
  MS:'50', MT:'51', GO:'52', DF:'53'
}

app.get('/api/territories/map', async (req, res) => {
  const uf = String(req.query.state || '').toUpperCase()
  if (uf && !ibgeStateCodes[uf]) return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  const target = uf
    ? 'estados/' + ibgeStateCodes[uf] + '?intrarregiao=municipio'
    : 'paises/BR?intrarregiao=UF'
  const url = 'https://servicodados.ibge.gov.br/api/v3/malhas/' + target + '&formato=application%2Fvnd.geo%2Bjson&qualidade=minima'
  try {
    const response = await fetch(url, { headers: { accept: 'application/geo+json, application/json' }, signal: AbortSignal.timeout(20000) })
    if (!response.ok) throw new Error('IBGE respondeu com HTTP ' + response.status)
    const data = await response.json()
    if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) throw new Error('O IBGE não retornou uma FeatureCollection GeoJSON válida.')
    res.json({ status: 'ok', source: url, level: uf ? 'municipality' : 'state', state: uf || null, data })
  } catch (error) {
    res.status(502).json({ status: 'unavailable', message: 'Não foi possível carregar a malha territorial oficial do IBGE.', detail: error.message })
  }
})

app.get('/api/territories/municipalities', async (req, res) => {
  const uf = String(req.query.state || '').toUpperCase()
  if (!states.some(([code]) => code === uf)) return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  try {
    const response = await fetch('https://servicodados.ibge.gov.br/api/v1/localidades/estados/' + uf + '/municipios', { signal: AbortSignal.timeout(15000) })
    if (!response.ok) throw new Error('IBGE respondeu com HTTP ' + response.status)
    const data = await response.json()
    res.json({ status: 'ok', data: data.map(item => ({ id: String(item.id), name: item.nome })).sort((a,b) => a.name.localeCompare(b.name, 'pt-BR')) })
  } catch (error) {
    res.status(502).json({ status: 'unavailable', data: [], message: 'Não foi possível carregar os municípios do IBGE.', detail: error.message })
  }
})

// Catálogo baseado nas operações publicadas na documentação Swagger do DEMAS.
const sinanParquetConfig = {
  dengue: { folder: 'Dengue', prefix: 'DENG', firstYear: 2010 },
  chikungunya: { folder: 'Chikungunya', prefix: 'CHIK', firstYear: 2014 },
  zika: { folder: 'Zikavirus', prefix: 'ZIKA', firstYear: 2015 }
}
const sinanAggregateCache = new Map()

function serializeSinanAggregate(dataset) {
  const serializeBucket = bucket => ({
    cases: bucket.cases,
    deaths: bucket.deaths,
    deathsUnderInvestigation: bucket.deathsUnderInvestigation,
    municipalities: [...bucket.municipalities],
    months: [...bucket.months.entries()]
  })
  return {
    disease: dataset.disease,
    year: dataset.year,
    source: dataset.source,
    sourceFormat: dataset.sourceFormat,
    sourceUpdatedAt: dataset.sourceUpdatedAt,
    sourceRecordCount: dataset.sourceRecordCount,
    discardedRecords: dataset.discardedRecords,
    duplicateRecords: dataset.duplicateRecords,
    byState: [...dataset.byState.entries()].map(([key, value]) => [key, serializeBucket(value)]),
    byMunicipality: [...dataset.byMunicipality.entries()].map(([key, value]) => [key, serializeBucket(value)])
  }
}

function hydrateSinanAggregate(payload) {
  const hydrateBucket = bucket => ({
    cases: Number(bucket.cases || 0),
    deaths: Number(bucket.deaths || 0),
    deathsUnderInvestigation: Number(bucket.deathsUnderInvestigation || 0),
    municipalities: new Set(bucket.municipalities || []),
    months: new Map(bucket.months || [])
  })
  return {
    ...payload,
    byState: new Map((payload.byState || []).map(([key, value]) => [key, hydrateBucket(value)])),
    byMunicipality: new Map((payload.byMunicipality || []).map(([key, value]) => [key, hydrateBucket(value)]))
  }
}
const ibgeCodeToUf = Object.fromEntries(Object.entries(ibgeStateCodes).map(([uf, code]) => [code, uf]))

function sinanParquetUrl(disease, year = 2026) {
  const config = sinanParquetConfig[disease]
  if (!config || year < 2025 || year > 2026) return null
  const shortYear = String(year).slice(-2)
  return 'https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SINAN/' + config.folder + '/parquet/' + config.prefix + 'BR' + shortYear + '.parquet.zip'
}

function sinanCsvUrl(disease, year) {
  const config = sinanParquetConfig[disease]
  if (!config || year < config.firstYear || year > 2024) return null
  const shortYear = String(year).slice(-2)
  return 'https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SINAN/' + config.folder + '/csv/' + config.prefix + 'BR' + shortYear + '.csv.zip'
}

function sinanSource(disease, year) {
  const parquet = sinanParquetUrl(disease, year)
  if (parquet) return { url: parquet, format: 'parquet' }
  const csv = sinanCsvUrl(disease, year)
  if (csv) return { url: csv, format: 'csv' }
  return null
}

async function loadSinanCsvZipStream(url, onRow) {
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) })
  if (!response.ok) throw new Error('Recurso SINAN respondeu HTTP ' + response.status)
  if (!response.body) throw new Error('A origem SINAN não disponibilizou um fluxo de leitura.')

  const { Unzip, UnzipInflate } = await import('fflate')
  const { createSinanCsvParser } = await import('./sinan-csv.js')
  const parser = createSinanCsvParser(onRow)
  const decoder = new TextDecoder('windows-1252')
  const chunks = createAsyncChunkQueue()
  let csvFound = false
  let finalChunkReceived = false

  const unzip = new Unzip()
  unzip.register(UnzipInflate)
  unzip.onfile = file => {
    if (!file.name.toLowerCase().endsWith('.csv')) return
    if (csvFound) {
      chunks.close(new Error('O ZIP oficial contém mais de um CSV; não foi possível escolher a base com segurança.'))
      return
    }
    csvFound = true
    file.ondata = (error, chunk, final) => {
      if (error) {
        chunks.close(error)
        return
      }
      if (chunks.push({ chunk, final }) && final) finalChunkReceived = true
      if (final) chunks.close()
    }
    file.start()
  }

  // Consome os blocos em paralelo à leitura da rede e cede o event loop
  // entre blocos descompactados para que health check e demais rotas respondam.
  const processing = (async () => {
    for await (const item of chunks) {
      const decoded = decoder.decode(item.chunk, { stream: !item.final })
      if (decoded) parser.push(decoded)
      if (item.final) {
        const tail = decoder.decode()
        if (tail) parser.push(tail)
        parser.finish()
      }
      await new Promise(resolve => setImmediate(resolve))
    }
    if (!finalChunkReceived) throw new Error('O fluxo CSV do ZIP terminou sem sinalizar o último bloco.')
    return parser.count
  })()

  const reader = response.body.getReader()
  try {
    while (true) {
      const { value, done } = await reader.read()
      unzip.push(value || new Uint8Array(0), done)
      if (done) break
    }
    if (!csvFound) chunks.close(new Error('O ZIP oficial não contém arquivo CSV.'))
    else if (!finalChunkReceived) chunks.close(new Error('O ZIP oficial terminou antes do último bloco CSV.'))
    return await processing
  } catch (error) {
    chunks.close(error)
    try { await reader.cancel() } catch {}
    throw error
  } finally {
    reader.releaseLock()
  }
}

function emptyAggregate() {
  return { cases: 0, deaths: 0, deathsUnderInvestigation: 0, municipalities: new Set(), months: new Map() }
}

function addToAggregate(bucket, municipalityCode, month, evolution) {
  bucket.cases += 1
  if (municipalityCode && municipalityCode !== '000000') bucket.municipalities.add(municipalityCode)
  if (evolution === '2') bucket.deaths += 1
  if (evolution === '4') bucket.deathsUnderInvestigation += 1
  if (month) {
    const current = bucket.months.get(month) || { cases: 0, deaths: 0 }
    current.cases += 1
    if (evolution === '2') current.deaths += 1
    bucket.months.set(month, current)
  }
}

async function loadSinanAggregate(disease, year) {
  const cacheKey = disease + ':' + year
  if (sinanAggregateCache.has(cacheKey)) return sinanAggregateCache.get(cacheKey)
  const task = (async () => {
    const persisted = await getSinanAggregateCache(cacheKey)
    if (persisted) {
      console.info('[sinan] Agregação recuperada do cache persistente', { disease, year })
      return hydrateSinanAggregate(persisted)
    }
    const source = sinanSource(disease, year)
    if (!source) throw new Error('Não há arquivo SINAN cadastrado para este agravo e ano.')
    let bytes
    if (source.format === 'parquet') {
      const response = await fetch(source.url, { signal: AbortSignal.timeout(90000) })
      if (!response.ok) throw new Error('Recurso SINAN respondeu HTTP ' + response.status)
      const zipped = new Uint8Array(await response.arrayBuffer())
      const { unzipSync } = await import('fflate')
      const entries = unzipSync(zipped)
      const entry = Object.entries(entries).find(([name]) => name.toLowerCase().endsWith('.parquet'))
      if (!entry) throw new Error('O ZIP oficial não contém arquivo PARQUET.')
      bytes = entry[1]
    }
    const byState = new Map()
    const byMunicipality = new Map()
    let discarded = 0
    let duplicate = 0

    function processRow(row) {
      if (row.TP_NOT && String(row.TP_NOT).trim() !== '2') return
      if (String(row.NDUPLIC_N || '').trim() === '2') { duplicate += 1; return }
      const classification = String(row.CLASSI_FIN ?? '').trim()
      const isDiscarded = disease === 'zika' ? classification === '2' : classification === '5'
      const isOtherArbovirus = disease === 'dengue'
        ? classification === '13'
        : disease === 'chikungunya' && ['10','11','12'].includes(classification)
      if (isDiscarded || isOtherArbovirus) { discarded += 1; return }

      const stateCode = String(row.SG_UF || '').replace(/\D/g, '').padStart(2, '0')
      if (!ibgeCodeToUf[stateCode]) return
      const municipalityCode = String(row.ID_MN_RESI || '').replace(/\D/g, '').slice(0, 6).padStart(6, '0')
      const parsedDate = parseSinanDate(row.DT_SIN_PRI || row.DT_NOTIFIC)
      if (parsedDate && parsedDate.getUTCFullYear() !== year) return
      const month = parsedDate
        ? parsedDate.getUTCFullYear() + '-' + String(parsedDate.getUTCMonth() + 1).padStart(2, '0')
        : null
      const evolution = String(row.EVOLUCAO ?? '').trim()

      if (!byState.has(stateCode)) byState.set(stateCode, emptyAggregate())
      addToAggregate(byState.get(stateCode), municipalityCode, month, evolution)
      if (municipalityCode !== '000000') {
        if (!byMunicipality.has(municipalityCode)) byMunicipality.set(municipalityCode, emptyAggregate())
        addToAggregate(byMunicipality.get(municipalityCode), municipalityCode, month, evolution)
      }
    }

    let sourceRecordCount = 0
    if (source.format === 'parquet') {
      const { parquetRead, parquetMetadata } = await import('hyparquet')
      const parquetBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
      const metadata = parquetMetadata(parquetBuffer)
      const columns = ['TP_NOT','SG_UF','ID_MN_RESI','CLASSI_FIN','EVOLUCAO','DT_SIN_PRI','DT_NOTIFIC','NDUPLIC_N']
      sourceRecordCount = Number(metadata.num_rows)
      const batchSize = 25000
      for (let rowStart = 0; rowStart < sourceRecordCount; rowStart += batchSize) {
        const rowEnd = Math.min(sourceRecordCount, rowStart + batchSize)
        const pendingChunks = new Map()
        await parquetRead({
          file: parquetBuffer,
          columns,
          rowStart,
          rowEnd,
          onChunk(chunk) {
            const key = chunk.rowStart + ':' + chunk.rowEnd
            let group = pendingChunks.get(key)
            if (!group) { group = {}; pendingChunks.set(key, group) }
            group[chunk.columnName] = chunk.columnData
            if (columns.every(column => group[column])) {
              const length = Math.min(chunk.rowEnd - chunk.rowStart, ...columns.map(column => group[column].length))
              for (let index = 0; index < length; index++) {
                const row = {}
                for (const column of columns) row[column] = group[column][index]
                processRow(row)
              }
              pendingChunks.delete(key)
            }
          }
        })
      }
    } else {
      sourceRecordCount = await loadSinanCsvZipStream(source.url, processRow)
    }

    const aggregate = {
      disease,
      year,
      source: source.url,
      sourceFormat: source.format,
      sourceUpdatedAt: source.format === 'parquet' ? '2026-11-28' : '2026-10-01',
      sourceRecordCount,
      discardedRecords: discarded,
      duplicateRecords: duplicate,
      byState,
      byMunicipality
    }
    await saveSinanAggregateCache(cacheKey, serializeSinanAggregate(aggregate), aggregate.sourceUpdatedAt)
    return aggregate
  })()
  sinanAggregateCache.set(cacheKey, task)
  while (sinanAggregateCache.size > 2) {
    const oldestKey = sinanAggregateCache.keys().next().value
    if (oldestKey === cacheKey) break
    sinanAggregateCache.delete(oldestKey)
  }
  try { return await task } catch (error) {
    sinanAggregateCache.delete(cacheKey)
    throw error
  }
}

async function inspectSinanParquet(disease, year = 2026) {
  const url = sinanParquetUrl(disease, year)
  if (!url) throw new Error('Base SINAN Parquet não cadastrada para este agravo.')
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (!response.ok) throw new Error('Recurso SINAN respondeu HTTP ' + response.status)
  const zipped = new Uint8Array(await response.arrayBuffer())
  const { unzipSync } = await import('fflate')
  const { parquetMetadata, parquetSchema, parquetReadObjects } = await import('hyparquet')
  const entries = unzipSync(zipped)
  const entry = Object.entries(entries).find(([name]) => name.toLowerCase().endsWith('.parquet'))
  if (!entry) throw new Error('O ZIP oficial não contém arquivo Parquet.')
  const bytes = entry[1]
  const parquetBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  const metadata = parquetMetadata(parquetBuffer)
  const schema = parquetSchema(metadata)
  const sample = await parquetReadObjects({ file: parquetBuffer, rowStart: 0, rowEnd: 3 })
  return {
    source: url,
    archiveBytes: zipped.byteLength,
    parquetFile: entry[0],
    parquetBytes: bytes.byteLength,
    rowCount: Number(metadata.num_rows),
    columns: (schema.children || []).map(column => column.element?.name).filter(Boolean),
    sample: JSON.parse(JSON.stringify(sample, (_key, value) => typeof value === 'bigint' ? value.toString() : value))
  }
}

app.get('/api/sources/sinan/inspect/:disease', async (req, res) => {
  const disease = String(req.params.disease || '').toLowerCase()
  const year = Number(req.query.year || 2026)
  if (!sinanParquetUrl(disease, year)) return res.status(400).json({ status: 'error', message: 'A inspeção técnica do Parquet está disponível apenas para 2025–2026.' })
  try {
    const data = await inspectSinanParquet(disease, year)
    res.json({ status: 'ok', disease, year, data })
  } catch (error) {
    res.status(502).json({ status: 'source_unavailable', message: error.message, source: sinanParquetUrl(disease, year), cause: error.cause?.code || null })
  }
})

const pniMonthNames = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez']
function pniCsvZipUrl(year, month) {
  const monthName = pniMonthNames[month - 1]
  return 'https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/PNI/csv/vacinacao_' + monthName + '_' + year + '_csv.zip'
}

app.get('/api/sources/pni/resources', async (req, res) => {
  const year = Number(req.query.year || 2026)
  if (!Number.isInteger(year) || year < 2020 || year > 2026) {
    return res.status(400).json({ status: 'error', message: 'Ano fora do catálogo PNI (2020–2026).' })
  }
  const results = await Promise.all(pniMonthNames.map(async (name, index) => {
    const url = pniCsvZipUrl(year, index + 1)
    try {
      const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(12000) })
      return {
        month: index + 1,
        monthName: name,
        url,
        available: response.ok,
        status: response.status,
        contentLength: Number(response.headers.get('content-length') || 0) || null,
        lastModified: response.headers.get('last-modified')
      }
    } catch (error) {
      return { month: index + 1, monthName: name, url, available: false, error: error.cause?.code || error.message }
    }
  }))
  res.json({ status: 'ok', year, source: 'Ministério da Saúde — Portal de Dados Abertos do SUS / PNI (arquivos mensais CSV)', resources: results })
})


app.get('/api/sources/pni/mirror-status', async (_req, res) => {
  const base = 'https://data.sidneybissoli.com/'
  const manifests = [
    { dataset: 'microdados', path: 'sipni/manifest.json', period: '2020+' },
    { dataset: 'doses', path: 'sipni/agregados/doses/manifest.json', period: '1994–2019' },
    { dataset: 'cobertura', path: 'sipni/agregados/cobertura/manifest.json', period: '1994–2019' }
  ]
  const results = await Promise.all(manifests.map(async item => {
    const url = base + item.path
    try {
      const response = await fetch(url, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(12000)
      })
      if (!response.ok) return { ...item, url, available: false, httpStatus: response.status }

      const manifest = await response.json()
      const partitions = manifest.partitions && typeof manifest.partitions === 'object'
        ? Object.entries(manifest.partitions)
        : []
      const totalRecords = partitions.reduce((sum, [, part]) => {
        const value = Number(part?.total_records ?? part?.record_count ?? part?.records)
        return sum + (Number.isFinite(value) ? value : 0)
      }, 0)
      const processingTimes = partitions
        .map(([, part]) => part?.processing_timestamp)
        .filter(value => typeof value === 'string')
        .sort()
      const samplePartition = ([key, part]) => {
        const files = part?.output_files ?? part?.files ?? []
        const fileEntries = Array.isArray(files) ? files : Object.entries(files).map(([name, value]) => ({ name, ...value }))
        return {
          key,
          fields: Object.keys(part || {}),
          recordCount: part?.total_records ?? part?.record_count ?? part?.records ?? null,
          sourceUrl: part?.source_url || null,
          sourceHash: part?.source_hash_md5 || part?.source_md5 || null,
          sourceSizeBytes: part?.source_size_bytes ?? part?.source_size ?? null,
          pipelineVersion: part?.pipeline_version || null,
          gitCommit: part?.git_commit || null,
          processingTimestamp: part?.processing_timestamp || null,
          outputFileCount: fileEntries.length,
          outputFilesSample: fileEntries.slice(0, 2)
        }
      }
      const ba2025 = partitions.filter(([key]) => /(?:ano|year)=2025/i.test(key) && /(?:uf|state)=BA/i.test(key))
      const ba2026 = partitions.filter(([key]) => /(?:ano|year)=2026/i.test(key) && /(?:uf|state)=BA/i.test(key))
      const example = ba2025[0] || ba2026[0] || partitions[0] || null
      const sourceSample = partitions.find(([, part]) => part?.source_url)?.[1] || null

      return {
        ...item,
        url,
        available: true,
        httpStatus: response.status,
        manifestFields: Object.keys(manifest),
        partitionCount: partitions.length,
        totalRecords: totalRecords || null,
        latestProcessingTimestamp: processingTimes.at(-1) || null,
        samplePartitionKeys: partitions.slice(0, 3).map(([key]) => key),
        ba2025PartitionCount: ba2025.length,
        ba2026PartitionCount: ba2026.length,
        samplePartition: example ? samplePartition(example) : null,
        sourceUrlSample: sourceSample?.source_url || null,
        hasSourceHash: Boolean(sourceSample?.source_hash_md5 || sourceSample?.source_md5),
        hasOutputHashes: Boolean(sourceSample?.output_files || sourceSample?.files)
      }
    } catch (error) {
      return { ...item, url, available: false, error: error.cause?.code || error.message }
    }
  }))
  res.json({
    status: 'ok',
    provider: 'healthbr-data — espelho comunitário de SI-PNI',
    providerRepository: 'https://github.com/SidneyBissoli/healthbr-data',
    provenancePolicy: 'https://github.com/SidneyBissoli/healthbr-data/blob/master/docs/policy-reproducibility-pt.md',
    officialOrigin: 'Ministério da Saúde / OpenDATASUS / DATASUS',
    note: 'Diagnóstico de manifestos. A disponibilidade e a existência de hashes não habilitam ingestão automática; validar esquema, códigos, licença e uma amostra contra a fonte original.',
    automatedIntegration: false,
    checkedAt: new Date().toISOString(),
    datasets: results
  })
})

app.get('/api/sources/pni/sample', async (req, res) => {
  const dataset = String(req.query.dataset || 'doses').toLowerCase()
  const year = Number(req.query.year || 2019)
  const state = String(req.query.state || 'BA').toUpperCase()
  if (!['doses', 'coverage'].includes(dataset)) {
    return res.status(400).json({ status: 'error', message: 'dataset deve ser doses ou coverage.' })
  }
  if (!Number.isInteger(year) || year < 1994 || year > 2019) {
    return res.status(400).json({ status: 'error', message: 'A amostra histórica aceita anos de 1994 a 2019.' })
  }
  if (!Object.hasOwn(ibgeStateCodes, state)) {
    return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  }
  const prefix = dataset === 'doses' ? 'sipni/agregados/doses' : 'sipni/agregados/cobertura'
  const manifestUrl = 'https://data.sidneybissoli.com/' + prefix + '/manifest.json'
  try {
    const manifestResponse = await fetch(manifestUrl, { signal: AbortSignal.timeout(15000) })
    if (!manifestResponse.ok) throw new Error('Manifesto respondeu HTTP ' + manifestResponse.status)
    const manifest = await manifestResponse.json()
    const partitionKey = year + '-' + state
    const partition = manifest.partitions?.[partitionKey]
    if (!partition) {
      return res.status(404).json({ status: 'not_found', message: 'Partição histórica não encontrada.', partitionKey })
    }
    const output = Array.isArray(partition.output_files) ? partition.output_files : []
    const fileEntry = output.find(item => item?.path?.endsWith('.parquet'))
    if (!fileEntry) throw new Error('Manifesto não contém arquivo Parquet para a partição.')
    const fileUrl = 'https://data.sidneybissoli.com/' + fileEntry.path
    const { asyncBufferFromUrl, parquetMetadataAsync, parquetSchema, parquetReadObjects } = await import('hyparquet')
    const file = await asyncBufferFromUrl({ url: fileUrl })
    const metadata = await parquetMetadataAsync(file)
    const schema = parquetSchema(metadata)
    const columns = schema.children.map(child => child.element.name)
    const selectedColumns = dataset === 'doses'
      ? ['ANO', 'UF', 'MUNIC', 'FX_ETARIA', 'IMUNO', 'DOSE', 'QT_DOSE', 'ANOMES', 'MES'].filter(name => columns.includes(name))
      : ['ANO', 'UF', 'MUNIC', 'IMUNO', 'QT_DOSE', 'POP', 'COBERT', 'COB'].filter(name => columns.includes(name))
    const rows = await parquetReadObjects({
      file,
      columns: selectedColumns,
      rowStart: 0,
      rowEnd: Math.min(25, Number(metadata.num_rows))
    })
    const sample = rows.slice(0, 10).map(row => Object.fromEntries(
      selectedColumns.map(column => [column, row[column] == null ? null : String(row[column])])
    ))
    const checks = {
      hasMunicipality: columns.includes('MUNIC'),
      hasDoseQuantity: columns.includes('QT_DOSE'),
      municipalityCodeLength: [...new Set(sample.map(row => String(row.MUNIC || '').replace(/\D/g, '').length).filter(Boolean))],
      rowSampleCount: rows.length
    }
    res.json({
      status: 'ok',
      source: 'healthbr-data mirror; official source recorded in partition provenance',
      dataset,
      year,
      state,
      partitionKey,
      partitionRecordCount: partition.total_records ?? null,
      file: {
        url: fileUrl,
        sizeBytes: fileEntry.size_bytes ?? null,
        sha256: fileEntry.sha256 ?? null,
        recordCount: fileEntry.record_count ?? null
      },
      parquet: {
        rowCount: Number(metadata.num_rows),
        columns,
        selectedColumns,
        checks
      },
      sourceProvenance: {
        url: partition.source_url ?? null,
        md5: partition.source_hash_md5 ?? partition.source_md5 ?? null,
        processingTimestamp: partition.processing_timestamp ?? null
      },
      sample
    })
  } catch (error) {
    res.status(502).json({
      status: 'source_unavailable',
      message: 'Não foi possível ler a partição de validação SI-PNI.',
      detail: error.cause?.code || error.message
    })
  }
})


const pniHistoricalCache = new Map()
const pniDictionary = JSON.parse(
  await (await import('node:fs/promises')).readFile(
    new URL('./data/sipni-dictionary.json', import.meta.url),
    'utf8'
  )
)

function pniMunicipalityCode(value) {
  const digits = String(value || '').replace(/\D/g, '')
  if (digits.length === 7) return digits.slice(0, 6)
  if (digits.length === 6) return digits
  return null
}

function pniNumber(value) {
  if (value == null || value === '') return 0
  const parsed = Number(String(value).trim().replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : 0
}

function pniLabel(dictionary, code, fallbackPrefix) {
  const key = String(code ?? '').trim()
  return dictionary[key] || (key ? fallbackPrefix + ' ' + key : 'Não informado')
}

async function loadPniHistoricalPartition(dataset, year, state) {
  const cacheKey = [dataset, year, state].join(':')
  if (pniHistoricalCache.has(cacheKey)) return pniHistoricalCache.get(cacheKey)
  const task = (async () => {
    const prefix = dataset === 'doses' ? 'sipni/agregados/doses' : 'sipni/agregados/cobertura'
    const manifestUrl = 'https://data.sidneybissoli.com/' + prefix + '/manifest.json'
    const manifestResponse = await fetch(manifestUrl, { signal: AbortSignal.timeout(15000) })
    if (!manifestResponse.ok) throw new Error('Manifesto SI-PNI respondeu HTTP ' + manifestResponse.status)
    const manifest = await manifestResponse.json()
    const partitionKey = year + '-' + state
    const partition = manifest.partitions?.[partitionKey]
    if (!partition) throw new Error('Partição histórica não encontrada: ' + partitionKey)
    const fileEntry = (Array.isArray(partition.output_files) ? partition.output_files : [])
      .find(item => item?.path?.endsWith('.parquet'))
    if (!fileEntry) throw new Error('Manifesto sem arquivo Parquet para ' + partitionKey)
    const fileUrl = 'https://data.sidneybissoli.com/' + fileEntry.path
    const { asyncBufferFromUrl, parquetMetadataAsync, parquetSchema, parquetReadObjects } = await import('hyparquet')
    const file = await asyncBufferFromUrl({ url: fileUrl })
    const metadata = await parquetMetadataAsync(file)
    const schema = parquetSchema(metadata)
    const columns = schema.children.map(child => child.element.name)
    const requested = dataset === 'doses'
      ? ['MUNIC', 'IMUNO', 'QT_DOSE', 'DOSE', 'FX_ETARIA', 'ANOMES', 'MES']
      : ['MUNIC', 'IMUNO', 'QT_DOSE', 'POP', 'COBERT', 'COB', 'DOSE', 'FX_ETARIA']
    const selectedColumns = requested.filter(name => columns.includes(name))
    const rows = await parquetReadObjects({ file, columns: selectedColumns })
    return {
      rows,
      columns,
      partition,
      partitionKey,
      file: fileEntry,
      fileUrl,
      rowCount: Number(metadata.num_rows),
      source: partition.source_url || null,
      processingTimestamp: partition.processing_timestamp || null
    }
  })()
  pniHistoricalCache.set(cacheKey, task)
  while (pniHistoricalCache.size > 2) {
    const oldestKey = pniHistoricalCache.keys().next().value
    if (oldestKey === cacheKey) break
    pniHistoricalCache.delete(oldestKey)
  }
  try {
    return await task
  } catch (error) {
    pniHistoricalCache.delete(cacheKey)
    throw error
  }
}

app.get('/api/vaccination/historical', async (req, res) => {
  const dataset = String(req.query.dataset || 'doses').toLowerCase()
  const year = Number(req.query.year)
  const state = String(req.query.state || '').toUpperCase()
  const municipality = req.query.municipality ? pniMunicipalityCode(req.query.municipality) : null
  const vaccineCode = req.query.vaccineCode ? String(req.query.vaccineCode).trim() : null
  const doseCode = req.query.doseCode ? String(req.query.doseCode).trim() : null
  const ageGroup = req.query.ageGroup ? String(req.query.ageGroup).trim() : null

  if (!['doses', 'coverage'].includes(dataset)) {
    return res.status(400).json({ status: 'error', message: 'dataset deve ser doses ou coverage.' })
  }
  if (!Number.isInteger(year) || year < 1994 || year > 2019) {
    return res.status(400).json({ status: 'error', message: 'A série histórica integrada cobre 1994 a 2019.' })
  }
  if (!states.some(([uf]) => uf === state)) {
    return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  }
  if (req.query.municipality && !municipality) {
    return res.status(400).json({ status: 'error', message: 'Informe um código IBGE de município com 6 ou 7 dígitos.' })
  }

  try {
    const sourceData = await loadPniHistoricalPartition(dataset, year, state)
    const municipalityRows = new Map()
    const vaccineRows = new Map()
    const doseRows = new Map()
    const ageRows = new Map()
    const monthlyRows = new Map()
    const coverageRecords = []
    let totalDoses = 0
    let selectedRecordCount = 0
    let selectedMunicipalities = new Set()

    const imunoDictionary = dataset === 'doses'
      ? pniDictionary.imunoDoses
      : pniDictionary.imunoCoverage

    for (const row of sourceData.rows) {
      const municipalityCode = pniMunicipalityCode(row.MUNIC)
      if (!municipalityCode) continue
      if (municipality && municipalityCode !== municipality) continue
      if (vaccineCode && String(row.IMUNO ?? '').trim() !== vaccineCode) continue
      if (doseCode && String(row.DOSE ?? '').trim() !== doseCode) continue
      if (ageGroup && String(row.FX_ETARIA ?? '').trim() !== ageGroup) continue

      const quantity = pniNumber(row.QT_DOSE)
      const immunobiologic = String(row.IMUNO ?? '').trim()
      const dose = String(row.DOSE ?? '').trim()
      const age = String(row.FX_ETARIA ?? '').trim()
      selectedRecordCount += 1
      selectedMunicipalities.add(municipalityCode)

      if (dataset === 'doses') {
        totalDoses += quantity
        const city = municipalityRows.get(municipalityCode) || { doses: 0, records: 0 }
        city.doses += quantity
        city.records += 1
        municipalityRows.set(municipalityCode, city)

        const vaccine = vaccineRows.get(immunobiologic) || { doses: 0, records: 0 }
        vaccine.doses += quantity
        vaccine.records += 1
        vaccineRows.set(immunobiologic, vaccine)

        const doseItem = doseRows.get(dose) || { doses: 0, records: 0 }
        doseItem.doses += quantity
        doseItem.records += 1
        doseRows.set(dose, doseItem)

        const ageItem = ageRows.get(age) || { doses: 0, records: 0 }
        ageItem.doses += quantity
        ageItem.records += 1
        ageRows.set(age, ageItem)

        const period = String(row.ANOMES || row.MES || '').trim()
        if (period) {
          const key = period.length === 6 ? period.slice(0,4) + '-' + period.slice(4,6) : period
          monthlyRows.set(key, (monthlyRows.get(key) || 0) + quantity)
        }
      } else {
        const coverageRaw = row.COBERT ?? row.COB
        const cityName = null
        coverageRecords.push({
          municipalityCode,
          vaccineCode: immunobiologic,
          vaccineName: pniLabel(imunoDictionary, immunobiologic, 'Código de imunobiológico'),
          ageGroupCode: age || null,
          ageGroupName: age ? pniLabel(pniDictionary.ageGroups, age, 'Faixa etária') : null,
          doseCode: dose || null,
          doseName: dose ? pniLabel(pniDictionary.doseTypes, dose, 'Dose') : null,
          doses: quantity,
          targetPopulation: pniNumber(row.POP),
          coveragePercent: coverageRaw == null || coverageRaw === '' ? null : pniNumber(coverageRaw),
          coverageRaw: coverageRaw == null ? null : String(coverageRaw)
        })
      }
    }

    if (dataset === 'doses') {
      const toBreakdown = (map, dictionary, prefix) => [...map.entries()]
        .map(([code, totals]) => ({
          code: code || null,
          name: pniLabel(dictionary, code, prefix),
          doses: totals.doses,
          records: totals.records
        }))
        .sort((a,b) => b.doses - a.doses)
      const municipalityBreakdown = [...municipalityRows.entries()]
        .map(([code, totals]) => ({ municipalityCode: code, ...totals }))
        .sort((a,b) => b.doses - a.doses)
      return res.json({
        status: 'ok',
        dataset,
        year,
        state,
        municipality: municipality || null,
        filters: { vaccineCode, doseCode, ageGroup },
        summary: {
          dosesApplied: totalDoses,
          sourceRows: selectedRecordCount,
          municipalities: selectedMunicipalities.size,
          immunobiologics: vaccineRows.size
        },
        vaccines: toBreakdown(vaccineRows, imunoDictionary, 'Código de imunobiológico'),
        doseTypes: toBreakdown(doseRows, pniDictionary.doseTypes, 'Dose'),
        ageGroups: toBreakdown(ageRows, pniDictionary.ageGroups, 'Faixa etária'),
        municipalities: municipality ? [] : municipalityBreakdown.slice(0, 100),
        monthlySeries: [...monthlyRows.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([period,doses]) => ({ period, doses })),
        source: {
          provider: 'healthbr-data — espelho comunitário de dados SI-PNI',
          officialOrigin: 'Ministério da Saúde / DATASUS — SI-PNI (DPNI)',
          license: 'CC-BY-4.0 (redistribuição healthbr-data)',
          mirrorRepository: 'https://github.com/SidneyBissoli/healthbr-data',
          originalFile: sourceData.source,
          processingTimestamp: sourceData.processingTimestamp,
          parquet: sourceData.fileUrl,
          sourceHash: sourceData.partition.source_md5 || sourceData.partition.source_hash_md5 || null,
          partitionRecords: sourceData.partition.total_records ?? null
        },
        methodology: {
          territory: 'MUNIC no arquivo DPNI; códigos com 7 dígitos (1994–2012) são normalizados para os 6 primeiros dígitos IBGE.',
          quantity: 'Soma de QT_DOSE após os filtros selecionados; não é cobertura vacinal.',
          caveat: 'A série histórica agregada termina em 2019 e possui mudanças de estrutura e códigos ao longo do tempo.'
        }
      })
    }

    coverageRecords.sort((a,b) => {
      if (a.municipalityCode !== b.municipalityCode) return a.municipalityCode.localeCompare(b.municipalityCode)
      return a.vaccineCode.localeCompare(b.vaccineCode)
    })
    const vaccineCounts = new Map()
    for (const item of coverageRecords) {
      const current = vaccineCounts.get(item.vaccineCode) || {
        code: item.vaccineCode,
        name: item.vaccineName,
        records: 0
      }
      current.records += 1
      vaccineCounts.set(item.vaccineCode, current)
    }
    const vaccineOptions = [...vaccineCounts.values()].sort((a,b) => a.name.localeCompare(b.name, 'pt-BR'))
    const doseTypeOptions = sourceData.columns.includes('DOSE')
      ? Object.entries(pniDictionary.doseTypes).map(([code,name]) => ({ code, name }))
      : []
    const ageGroupOptions = sourceData.columns.includes('FX_ETARIA')
      ? Object.entries(pniDictionary.ageGroups).map(([code,name]) => ({ code, name }))
      : []
    const limitedRecords = coverageRecords.slice(0, 500)
    return res.json({
      status: 'ok',
      dataset,
      year,
      state,
      municipality: municipality || null,
      filters: { vaccineCode, doseCode, ageGroup },
      summary: {
        indicatorRows: coverageRecords.length,
        municipalities: selectedMunicipalities.size,
        immunobiologics: vaccineOptions.length,
        returnedRows: limitedRecords.length,
        truncated: coverageRecords.length > limitedRecords.length
      },
      vaccineOptions,
      doseTypes: doseTypeOptions,
      ageGroups: ageGroupOptions,
      coverageRecords: vaccineCode ? limitedRecords : [],
      source: {
        provider: 'healthbr-data — espelho comunitário de dados SI-PNI',
        officialOrigin: 'Ministério da Saúde / DATASUS — SI-PNI (CPNI)',
        license: 'CC-BY-4.0 (redistribuição healthbr-data)',
        mirrorRepository: 'https://github.com/SidneyBissoli/healthbr-data',
        originalFile: sourceData.source,
        processingTimestamp: sourceData.processingTimestamp,
        parquet: sourceData.fileUrl,
        sourceHash: sourceData.partition.source_md5 || sourceData.partition.source_hash_md5 || null,
        partitionRecords: sourceData.partition.total_records ?? null
      },
      methodology: {
        territory: 'MUNIC no arquivo CPNI; códigos com 7 dígitos (1994–2012) são normalizados para os 6 primeiros dígitos IBGE.',
        coverage: 'COBERT/COB é o percentual oficial da linha, exibido por município e imunobiológico. Percentuais não são somados nem promediados entre vacinas.',
        caveat: 'Há transições de esquema: até 2012 existem FX_ETARIA e DOSE; a partir de 2013 o indicador composto muda e essas colunas deixam de existir.'
      }
    })
  } catch (error) {
    res.status(502).json({
      status: 'source_unavailable',
      message: 'Não foi possível consultar a partição histórica de vacinação do SI-PNI.',
      detail: error.cause?.code || error.message
    })
  }
})

app.get('/api/sources/pni/microdata-schema', async (req, res) => {
  const year = Number(req.query.year || 2026)
  const state = String(req.query.state || 'BA').toUpperCase()
  const requestedMonth = req.query.month ? String(req.query.month).padStart(2, '0') : null

  if (!Number.isInteger(year) || year < 2020 || year > 2026) {
    return res.status(400).json({ status: 'error', message: 'O diagnóstico de microdados aceita anos entre 2020 e 2026.' })
  }
  if (!Object.hasOwn(ibgeStateCodes, state)) {
    return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  }
  if (requestedMonth && !/^(0[1-9]|1[0-2])$/.test(requestedMonth)) {
    return res.status(400).json({ status: 'error', message: 'Informe um mês entre 01 e 12.' })
  }

  const manifestUrl = 'https://data.sidneybissoli.com/sipni/manifest.json'
  try {
    const response = await fetch(manifestUrl, { signal: AbortSignal.timeout(20000) })
    if (!response.ok) throw new Error('Manifesto SI-PNI respondeu HTTP ' + response.status)
    const manifest = await response.json()
    const yearPartitions = Object.keys(manifest.partitions || {})
      .filter(key => key.startsWith(String(year) + '-'))
      .sort()
    const availableMonths = yearPartitions.map(key => key.slice(5, 7))
    const partitionKey = requestedMonth ? String(year) + '-' + requestedMonth : yearPartitions.at(-1)
    const partition = partitionKey ? manifest.partitions?.[partitionKey] : null
    if (!partition) {
      return res.status(404).json({
        status: 'not_found',
        message: 'Não existe partição publicada para o ano/mês solicitado.',
        year,
        state,
        availableMonths
      })
    }
    const outputFiles = Array.isArray(partition.output_files) ? partition.output_files : []
    const stateFiles = outputFiles.filter(item =>
      typeof item?.path === 'string' &&
      item.path.includes('/ano=' + year + '/mes=' + partitionKey.slice(5) + '/uf=' + state + '/') &&
      item.path.toLowerCase().endsWith('.parquet')
    )
    if (!stateFiles.length) {
      return res.status(404).json({
        status: 'partition_file_missing',
        message: 'O manifesto não lista arquivo Parquet para a UF neste mês.',
        year,
        month: partitionKey.slice(5),
        state,
        availableMonths,
        monthlyRecords: partition.total_records ?? null
      })
    }
    const fileEntry = stateFiles[0]
    const fileUrl = 'https://data.sidneybissoli.com/' + fileEntry.path
    const { asyncBufferFromUrl, parquetMetadataAsync, parquetSchema } = await import('hyparquet')
    const file = await asyncBufferFromUrl({ url: fileUrl })
    const metadata = await parquetMetadataAsync(file)
    const schema = parquetSchema(metadata)
    const columns = schema.children.map(child => child.element.name)
    const residenceMunicipalityCandidates = ['co_municipio_paciente', 'co_municipio_residencia', 'co_municipio_ibge', 'co_municipio_residencia_paciente']
    const residenceStateCandidates = ['sg_uf_paciente', 'sg_uf_residencia', 'sg_uf_paciente_residencia']
    const establishmentMunicipalityCandidates = ['co_municipio_estabelecimento']
    const establishmentStateCandidates = ['sg_uf_estabelecimento']
    const hasAny = names => names.filter(name => columns.includes(name))
    res.json({
      status: 'ok',
      automatedIntegration: false,
      dataset: 'SI-PNI microdados de vacinação de rotina',
      year,
      month: partitionKey.slice(5),
      state,
      availableMonths,
      partition: {
        key: partitionKey,
        monthlyRecordCount: partition.total_records ?? null,
        processingTimestamp: partition.processing_timestamp ?? null,
        sourceUrl: partition.source_url ?? null,
        sourceHash: partition.source_hash_md5 ?? null,
        fileCountForState: stateFiles.length
      },
      sampleFile: {
        url: fileUrl,
        sizeBytes: fileEntry.size_bytes ?? null,
        sha256: fileEntry.sha256 ?? null,
        rows: Number(metadata.num_rows)
      },
      schema: {
        columnCount: columns.length,
        columns,
        vaccinationDate: columns.includes('dt_vacina') ? 'dt_vacina' : null,
        vaccineCode: columns.includes('co_vacina') ? 'co_vacina' : null,
        vaccineName: columns.includes('ds_vacina') ? 'ds_vacina' : null,
        doseCode: columns.includes('co_dose_vacina') ? 'co_dose_vacina' : null,
        doseName: columns.includes('ds_dose_vacina') ? 'ds_dose_vacina' : null,
        residenceMunicipalityFields: hasAny(residenceMunicipalityCandidates),
        residenceStateFields: hasAny(residenceStateCandidates),
        establishmentMunicipalityFields: hasAny(establishmentMunicipalityCandidates),
        establishmentStateFields: hasAny(establishmentStateCandidates)
      },
      provenance: {
        provider: 'healthbr-data — espelho comunitário',
        officialOrigin: 'Ministério da Saúde / OpenDATASUS (JSON SI-PNI)',
        license: 'CC-BY-4.0',
        repository: 'https://github.com/SidneyBissoli/healthbr-data',
        note: 'Somente metadados de schema são retornados; nenhum registro individual é exposto. A integração ainda exige confirmar o campo de residência no dicionário oficial e validar regras de deduplicação.'
      },
      checkedAt: new Date().toISOString()
    })
  } catch (error) {
    res.status(502).json({
      status: 'source_unavailable',
      message: 'Não foi possível inspecionar o schema dos microdados SI-PNI.',
      detail: error.cause?.code || error.message
    })
  }
})

app.get('/api/sources/pni/microdata-quality', async (req, res) => {
  const year = Number(req.query.year || 2026)
  const state = String(req.query.state || 'BA').toUpperCase()
  const requestedMonth = req.query.month ? String(req.query.month).padStart(2, '0') : '12'
  if (!Number.isInteger(year) || year < 2020 || year > 2026) {
    return res.status(400).json({ status: 'error', message: 'O diagnóstico aceita anos entre 2020 e 2026.' })
  }
  if (!Object.hasOwn(ibgeStateCodes, state)) {
    return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  }
  if (!/^(0[1-9]|1[0-2])$/.test(requestedMonth)) {
    return res.status(400).json({ status: 'error', message: 'Informe um mês entre 01 e 12.' })
  }
  const partitionKey = String(year) + '-' + requestedMonth
  try {
    const response = await fetch('https://data.sidneybissoli.com/sipni/manifest.json', { signal: AbortSignal.timeout(20000) })
    if (!response.ok) throw new Error('Manifesto SI-PNI respondeu HTTP ' + response.status)
    const manifest = await response.json()
    const partition = manifest.partitions?.[partitionKey]
    if (!partition) {
      return res.status(404).json({ status: 'not_found', message: 'Partição mensal não encontrada.', partitionKey })
    }
    const outputFiles = Array.isArray(partition.output_files) ? partition.output_files : []
    const stateFiles = outputFiles.filter(item =>
      typeof item?.path === 'string' &&
      item.path.includes('/ano=' + year + '/mes=' + requestedMonth + '/uf=' + state + '/') &&
      item.path.toLowerCase().endsWith('.parquet')
    )
    if (!stateFiles.length) {
      return res.status(404).json({ status: 'partition_file_missing', message: 'Nenhum arquivo Parquet foi encontrado para a UF nesse mês.', partitionKey, state })
    }

    const { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } = await import('hyparquet')
    const { compressors } = await import('hyparquet-compressors')
    const candidates = [
      'co_documento','co_troca_documento','st_documento','dt_deletado_rnds','dt_deleted',
      'dt_vacina','co_municipio_paciente','sg_uf_paciente'
    ]
    const statusCounts = {}
    const patientStateCounts = {}
    const documentIds = new Set()
    let parquetRows = 0
    let duplicateDocumentIds = 0
    let replacementLinks = 0
    let deletedTimestamps = 0
    let missingResidenceMunicipality = 0
    let missingResidenceState = 0
    let missingVaccinationDate = 0
    let residenceMatchesFacilityState = 0
    let residenceDiffersFromFacilityState = 0
    let availableFields = null
    const fileSamples = []

    for (const fileEntry of stateFiles) {
      const fileUrl = 'https://data.sidneybissoli.com/' + fileEntry.path
      const file = await asyncBufferFromUrl({ url: fileUrl })
      const metadata = await parquetMetadataAsync(file)
      if (!availableFields) {
        const { parquetSchema } = await import('hyparquet')
        const schema = parquetSchema(metadata)
        availableFields = schema.children.map(child => child.element.name)
      }
      const selectedColumns = candidates.filter(name => availableFields.includes(name))
      const rows = await parquetReadObjects({ file, columns: selectedColumns, compressors })
      parquetRows += rows.length

      for (const row of rows) {
        const status = String(row.st_documento ?? '(ausente)').trim().toLowerCase()
        statusCounts[status] = (statusCounts[status] || 0) + 1
        const documentId = String(row.co_documento ?? '').trim()
        if (documentId) {
          if (documentIds.has(documentId)) duplicateDocumentIds += 1
          else documentIds.add(documentId)
        }
        if (String(row.co_troca_documento ?? '').trim()) replacementLinks += 1
        if (String(row.dt_deletado_rnds ?? row.dt_deleted ?? '').trim()) deletedTimestamps += 1
        if (!String(row.co_municipio_paciente ?? '').trim()) missingResidenceMunicipality += 1
        if (!String(row.sg_uf_paciente ?? '').trim()) missingResidenceState += 1
        if (!String(row.dt_vacina ?? '').trim()) missingVaccinationDate += 1
        const patientUF = String(row.sg_uf_paciente ?? '').trim().toUpperCase()
        if (patientUF) {
          patientStateCounts[patientUF] = (patientStateCounts[patientUF] || 0) + 1
          if (patientUF === state) residenceMatchesFacilityState += 1
          else residenceDiffersFromFacilityState += 1
        }
      }
      if (fileSamples.length < 3) {
        fileSamples.push({
          path: fileEntry.path,
          rows: Number(metadata.num_rows),
          sizeBytes: fileEntry.size_bytes ?? null,
          sha256: fileEntry.sha256 ?? null
        })
      }
    }

    res.json({
      status: 'ok',
      scope: 'all Parquet files in one month and one establishment-state partition; quality counts only, not annual totals',
      year,
      month: requestedMonth,
      establishmentState: state,
      sample: {
        parquetFileCount: stateFiles.length,
        parquetRows,
        duplicateDocumentIds,
        uniqueDocumentIds: documentIds.size,
        replacementLinks,
        deletedTimestamps,
        missingResidenceMunicipality,
        missingResidenceState,
        missingVaccinationDate,
        documentStatusCounts: statusCounts,
        patientStateCounts,
        residenceMatchesFacilityState,
        residenceDiffersFromFacilityState
      },
      fields: {
        residenceMunicipality: availableFields?.includes('co_municipio_paciente') || false,
        residenceState: availableFields?.includes('sg_uf_paciente') || false,
        facilityMunicipality: availableFields?.includes('co_municipio_estabelecimento') || false,
        facilityState: availableFields?.includes('sg_uf_estabelecimento') || false,
        documentStatus: availableFields?.includes('st_documento') || false,
        replacementLink: availableFields?.includes('co_troca_documento') || false,
        deletionTimestamp: availableFields?.includes('dt_deletado_rnds') || availableFields?.includes('dt_deleted') || false
      },
      fileSamples,
      officialDictionary: 'https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/dbbni/Dicionario_tb_ria_rotina.pdf',
      methodology: 'O dicionário oficial define st_documento como status que informa se o documento foi substituído/alterado ou é um registro final. O resumo da qualidade percorre todos os arquivos Parquet de um mês e uma UF de estabelecimento, sem retornar dados individuais.',
      checkedAt: new Date().toISOString()
    })
  } catch (error) {
    res.status(502).json({
      status: 'source_unavailable',
      message: 'Não foi possível avaliar a qualidade da amostra de microdados SI-PNI.',
      detail: error.cause?.code || error.message
    })
  }
})


const pniResidenceCoverageDashboard = 'https://infoms.saude.gov.br/extensions/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_COBERTURA_RESIDENCIA/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_COBERTURA_RESIDENCIA.html'

app.get('/api/vaccination/residence/source', (_req, res) => {
  res.json({
    status: 'reference_only',
    dataset: 'Cobertura vacinal — Calendário Nacional por residência',
    period: { from: 2023, to: 2026 },
    territorialBasis: 'residence',
    territorialLabel: 'Município de residência do cidadão',
    officialDashboard: pniResidenceCoverageDashboard,
    officialOrigin: 'Ministério da Saúde — SEIDIGI/DEMAS — Rede Nacional de Dados em Saúde (RNDS)',
    automatedIntegration: false,
    integrationStatus: 'official_dashboard_reference',
    methodology: {
      numerator: 'Doses aplicadas registradas na RNDS, conforme o indicador e esquema vacinal.',
      denominator: 'Para menores de 1 ano e 1 ano: SINASC do ano vigente; para pessoas com 2 anos ou mais: Censo 2022/IBGE, conforme nota informativa do Ministério da Saúde.',
      update: 'Atualização mensal; os dados vacinais podem ser apresentados com defasagem aproximada de dois meses.',
      caveat: 'A cobertura pode ultrapassar 100% por mobilidade entre municípios, inconsistências cadastrais ou diferenças nos denominadores.'
    },
    note: 'O painel oficial foi identificado, mas a extração automatizada de seus dados ainda não foi validada. Nenhum percentual é estimado ou reconstruído a partir dos microdados por município de aplicação.',
    relatedHistoricalEndpoint: '/api/vaccination/historical?dataset=coverage&year=2019&state=BA',
    checkedAt: new Date().toISOString()
  })
})

app.get('/api/vaccination/recent/availability', async (req, res) => {
  const year = Number(req.query.year || 2026)
  const state = String(req.query.state || '').toUpperCase()
  if (!Number.isInteger(year) || year < 2020 || year > 2026) {
    return res.status(400).json({ status: 'error', message: 'Os microdados SI-PNI aceitam anos entre 2020 e 2026.' })
  }
  if (!Object.hasOwn(ibgeStateCodes, state)) {
    return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  }
  try {
    const response = await fetch('https://data.sidneybissoli.com/sipni/manifest.json', { signal: AbortSignal.timeout(20000) })
    if (!response.ok) throw new Error('Manifesto SI-PNI respondeu HTTP ' + response.status)
    const manifest = await response.json()
    const months = Object.entries(manifest.partitions || {})
      .filter(([key]) => key.startsWith(String(year) + '-'))
      .map(([key, partition]) => {
        const month = key.slice(5, 7)
        const files = (Array.isArray(partition.output_files) ? partition.output_files : []).filter(item =>
          typeof item?.path === 'string' &&
          item.path.includes('/ano=' + year + '/mes=' + month + '/uf=' + state + '/') &&
          item.path.toLowerCase().endsWith('.parquet')
        )
        return {
          month,
          available: files.length > 0,
          fileCount: files.length,
          monthlyManifestRecords: partition.total_records ?? null,
          processingTimestamp: partition.processing_timestamp ?? null,
          officialSource: partition.source_url ?? null
        }
      })
      .sort((a, b) => a.month.localeCompare(b.month))
    res.json({
      status: 'ok',
      dataset: 'SI-PNI microdados de vacinação de rotina',
      year,
      state,
      territorialBasis: 'establishment',
      territorialLabel: 'Município do estabelecimento de saúde',
      availableMonths: months.filter(item => item.available).map(item => item.month),
      months,
      source: {
        provider: 'healthbr-data — espelho comunitário',
        officialOrigin: 'Ministério da Saúde / OpenDATASUS — SI-PNI microdados',
        license: 'CC-BY-4.0',
        repository: 'https://github.com/SidneyBissoli/healthbr-data'
      },
      checkedAt: new Date().toISOString()
    })
  } catch (error) {
    res.status(502).json({
      status: 'source_unavailable',
      message: 'Não foi possível consultar a disponibilidade mensal dos microdados SI-PNI.',
      detail: error.cause?.code || error.message
    })
  }
})

const pniRecentPartitionCache = new Map()

app.get('/api/vaccination/recent', async (req, res) => {
  const year = Number(req.query.year)
  const month = String(req.query.month || '').padStart(2, '0')
  const state = String(req.query.state || '').toUpperCase()
  const municipality = req.query.municipality ? pniMunicipalityCode(req.query.municipality) : null
  const vaccineCode = req.query.vaccineCode ? String(req.query.vaccineCode).trim() : null
  const doseCode = req.query.doseCode ? String(req.query.doseCode).trim() : null

  if (!Number.isInteger(year) || year < 2020 || year > 2026) {
    return res.status(400).json({ status: 'error', message: 'Os microdados SI-PNI aceitam anos entre 2020 e 2026.' })
  }
  if (!/^(0[1-9]|1[0-2])$/.test(month)) {
    return res.status(400).json({ status: 'error', message: 'Informe um mês entre 01 e 12.' })
  }
  if (!Object.hasOwn(ibgeStateCodes, state)) {
    return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  }
  if (req.query.municipality && !municipality) {
    return res.status(400).json({ status: 'error', message: 'Informe um código IBGE de município com 6 ou 7 dígitos.' })
  }

  const cacheKey = [year, month, state].join('-')
  try {
    let partitionData = pniRecentPartitionCache.get(cacheKey)
    if (!partitionData) {
      const response = await fetch('https://data.sidneybissoli.com/sipni/manifest.json', { signal: AbortSignal.timeout(20000) })
      if (!response.ok) throw new Error('Manifesto SI-PNI respondeu HTTP ' + response.status)
      const manifest = await response.json()
      const partition = manifest.partitions?.[[year, month].join('-')]
      if (!partition) {
        return res.status(404).json({ status: 'not_found', message: 'Não existe partição SI-PNI publicada para o mês solicitado.' })
      }
      const outputFiles = Array.isArray(partition.output_files) ? partition.output_files : []
      const stateFiles = outputFiles.filter(item =>
        typeof item?.path === 'string' &&
        item.path.includes('/ano=' + year + '/mes=' + month + '/uf=' + state + '/') &&
        item.path.toLowerCase().endsWith('.parquet')
      )
      if (!stateFiles.length) {
        return res.status(404).json({
          status: 'partition_file_missing',
          message: 'Não existem arquivos de microdados publicados para a UF de estabelecimento neste mês.',
          year, month, state
        })
      }

      const { asyncBufferFromUrl, parquetMetadataAsync, parquetReadObjects } = await import('hyparquet')
      const { compressors } = await import('hyparquet-compressors')
      const wantedColumns = [
        'co_documento','co_troca_documento','st_documento','dt_deletado_rnds',
        'dt_vacina','co_municipio_estabelecimento','co_vacina','sg_imunobiologico',
        'co_dose_vacina','ds_tipo_dose'
      ]
      const allRows = []
      const documentIds = new Set()
      let duplicateDocumentIds = 0
      let excludedDocumentStatuses = 0
      let excludedDeletedDocuments = 0
      let includedReplacementDocuments = 0
      let sourceRows = 0
      const fileChecks = []

      for (const fileEntry of stateFiles) {
        const fileUrl = 'https://data.sidneybissoli.com/' + fileEntry.path
        const file = await asyncBufferFromUrl({ url: fileUrl })
        const metadata = await parquetMetadataAsync(file)
        const { parquetSchema } = await import('hyparquet')
        const columns = parquetSchema(metadata).children.map(child => child.element.name)
        const selectedColumns = wantedColumns.filter(name => columns.includes(name))
        for (const required of ['co_documento','st_documento','dt_vacina','co_municipio_estabelecimento','co_vacina','co_dose_vacina']) {
          if (!columns.includes(required)) throw new Error('Coluna obrigatória ausente no Parquet: ' + required)
        }
        const rows = await parquetReadObjects({ file, columns: selectedColumns, compressors })
        sourceRows += rows.length
        for (const row of rows) {
          const status = String(row.st_documento ?? '').trim().toLowerCase()
          if (status !== 'final') {
            excludedDocumentStatuses += 1
            continue
          }
          if (String(row.dt_deletado_rnds ?? '').trim()) {
            excludedDeletedDocuments += 1
            continue
          }
          const documentId = String(row.co_documento ?? '').trim()
          if (!documentId) continue
          if (documentIds.has(documentId)) {
            duplicateDocumentIds += 1
            continue
          }
          documentIds.add(documentId)
          if (String(row.co_troca_documento ?? '').trim()) includedReplacementDocuments += 1

          const vaccinationDate = String(row.dt_vacina ?? '').trim()
          if (!vaccinationDate.startsWith(String(year) + '-' + month)) continue
          const facilityMunicipality = pniMunicipalityCode(row.co_municipio_estabelecimento)
          if (!facilityMunicipality) continue
          const vaccine = String(row.co_vacina ?? '').trim()
          const dose = String(row.co_dose_vacina ?? '').trim()

          allRows.push({
            municipalityCode: facilityMunicipality,
            vaccineCode: vaccine,
            vaccineName: String(row.sg_imunobiologico ?? '').trim() || ('Código ' + vaccine),
            doseCode: dose,
            doseName: String(row.ds_tipo_dose ?? '').trim() || ('Dose ' + dose)
          })
        }
        if (fileChecks.length < 3) {
          fileChecks.push({
            rows: Number(metadata.num_rows),
            path: fileEntry.path,
            sha256: fileEntry.sha256 ?? null
          })
        }
      }

      partitionData = {
        allRows,
        stateFilesCount: stateFiles.length,
        sourceRows,
        duplicateDocumentIds,
        excludedDocumentStatuses,
        excludedDeletedDocuments,
        includedReplacementDocuments,
        fileChecks,
        officialSource: partition.source_url ?? null,
        processingTimestamp: partition.processing_timestamp ?? null,
        monthlyManifestRecordCount: partition.total_records ?? null
      }
      pniRecentPartitionCache.set(cacheKey, partitionData)
      while (pniRecentPartitionCache.size > 2) {
        pniRecentPartitionCache.delete(pniRecentPartitionCache.keys().next().value)
      }
    }

    const municipalityCounts = new Map()
    const vaccineCounts = new Map()
    const doseCounts = new Map()
    let selectedRows = 0
    for (const row of partitionData.allRows) {
      if (municipality && row.municipalityCode !== municipality) continue
      if (vaccineCode && row.vaccineCode !== vaccineCode) continue
      if (doseCode && row.doseCode !== doseCode) continue
      selectedRows += 1
      const city = municipalityCounts.get(row.municipalityCode) || 0
      municipalityCounts.set(row.municipalityCode, city + 1)
      const vaccineKey = row.vaccineCode
      const vaccine = vaccineCounts.get(vaccineKey) || { code: vaccineKey, name: row.vaccineName, doses: 0 }
      vaccine.doses += 1
      vaccineCounts.set(vaccineKey, vaccine)
      const doseKey = row.doseCode
      const dose = doseCounts.get(doseKey) || { code: doseKey, name: row.doseName, doses: 0 }
      dose.doses += 1
      doseCounts.set(doseKey, dose)
    }

    const topMunicipalities = [...municipalityCounts.entries()]
      .map(([municipalityCode, doses]) => ({ municipalityCode, doses }))
      .sort((a,b) => b.doses - a.doses)
    const vaccines = [...vaccineCounts.values()].sort((a,b) => b.doses - a.doses)
    const doseTypes = [...doseCounts.values()].sort((a,b) => b.doses - a.doses)
    res.json({
      status: 'ok',
      dataset: 'microdata',
      year,
      month,
      state,
      municipality,
      territorialBasis: 'establishment',
      territorialLabel: 'Local de aplicação (município do estabelecimento de saúde)',
      filters: { vaccineCode, doseCode },
      summary: {
        dosesApplied: selectedRows,
        sourceRows: partitionData.sourceRows,
        municipalities: municipalityCounts.size,
        immunobiologics: vaccineCounts.size,
        filesRead: partitionData.stateFilesCount,
        duplicateDocumentIdsExcluded: partitionData.duplicateDocumentIds,
        invalidDocumentStatusExcluded: partitionData.excludedDocumentStatuses,
        deletedDocumentsExcluded: partitionData.excludedDeletedDocuments,
        replacementDocumentsIncluded: partitionData.includedReplacementDocuments
      },
      vaccines,
      doseTypes,
      municipalities: municipality ? [] : topMunicipalities.slice(0, 100),
      source: {
        provider: 'healthbr-data — espelho comunitário',
        officialOrigin: 'Ministério da Saúde / OpenDATASUS — SI-PNI microdados',
        license: 'CC-BY-4.0',
        mirrorRepository: 'https://github.com/SidneyBissoli/healthbr-data',
        originalSource: partitionData.officialSource,
        processingTimestamp: partitionData.processingTimestamp,
        manifestMonthlyRecords: partitionData.monthlyManifestRecordCount,
        sampleFiles: partitionData.fileChecks
      },
      methodology: {
        territory: 'Por limitação de particionamento, esta consulta agrega registros por UF e município do estabelecimento de aplicação, não por residência do paciente.',
        documentStatus: 'Inclui somente st_documento=final. Registros com status diferente de final e documentos com dt_deletado_rnds preenchido são excluídos.',
        replacements: 'O novo documento de substituição permanece como registro ativo; os documentos anteriores não devem ser contados novamente. O campo co_troca_documento é informado apenas como indicador de qualidade.',
        count: 'Cada documento final único representa um registro de dose; não representa uma pessoa única. Não somar este total a indicadores baseados em município de residência.'
      }
    })
  } catch (error) {
    res.status(502).json({
      status: 'source_unavailable',
      message: 'Não foi possível consultar os microdados de vacinação para o período selecionado.',
      detail: error.cause?.code || error.message
    })
  }
})

app.get('/api/sources/pni/sipni-form', async (_req, res) => {
  const url = 'https://sipni.datasus.gov.br/si-pni-web/faces/relatorio/consolidado/dosesAplicadasMensal.jsf'
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; SaudeEmDados/1.0)' },
      signal: AbortSignal.timeout(20000)
    })
    const html = await response.text()
    const forms = [...html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].map((match, index) => {
      const attrs = match[1]
      const body = match[2]
      const getAttr = (source, name) => source.match(new RegExp(name + '="([^"]*)"', 'i'))?.[1] || ''
      const inputs = [...body.matchAll(/<input\b([^>]*)>/gi)].map(item => ({
        type: getAttr(item[1], 'type'),
        name: getAttr(item[1], 'name'),
        id: getAttr(item[1], 'id'),
        value: getAttr(item[1], 'value')
      }))
      const selects = [...body.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)].map(item => {
        const options = [...item[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map(option => ({
          value: getAttr(option[1], 'value'),
          label: option[2].replace(/<[^>]+>/g, '').trim()
        }))
        return { name: getAttr(item[1], 'name'), id: getAttr(item[1], 'id'), optionCount: options.length, options: options.slice(0, 60) }
      })
      return {
        index,
        id: getAttr(attrs, 'id'),
        name: getAttr(attrs, 'name'),
        action: getAttr(attrs, 'action'),
        method: getAttr(attrs, 'method') || 'get',
        inputs,
        selects
      }
    })
    res.json({
      status: response.ok ? 'ok' : 'source_unavailable',
      httpStatus: response.status,
      contentType: response.headers.get('content-type'),
      htmlLength: html.length,
      formCount: forms.length,
      forms,
      pageHasViewState: html.includes('javax.faces.ViewState'),
      checkedAt: new Date().toISOString()
    })
  } catch (error) {
    res.status(502).json({ status: 'source_unavailable', message: 'Não foi possível inspecionar o formulário SI-PNI.', detail: error.cause?.code || error.message })
  }
})

app.get('/api/sources/pni/official-reports', async (_req, res) => {
  const reports = [
    {
      id: 'doses-monthly',
      title: 'SI-PNI — Consolidado de doses aplicadas',
      url: 'https://sipni.datasus.gov.br/si-pni-web/faces/relatorio/consolidado/dosesAplicadasMensal.jsf',
      granularity: 'UF e município, com totalização mensal',
      filters: ['UF', 'município', 'ano', 'estratégia', 'produto', 'dose'],
      automatedIntegration: false
    },
    {
      id: 'coverage-influenza',
      title: 'SI-PNI — Cobertura vacinal da campanha de influenza',
      url: 'https://sipni.datasus.gov.br/si-pni-web/faces/relatorio/consolidado/coberturaVacinalCampanhaInfluenza.jsf',
      granularity: 'Estado, regional e município conforme filtros do relatório',
      filters: ['região', 'UF', 'município'],
      automatedIntegration: false
    },
    {
      id: 'tabnet-coverage',
      title: 'DATASUS Tabnet — Cobertura vacinal',
      url: 'https://datasus.saude.gov.br/informacoes-de-saude-tabnet/',
      granularity: 'Município, UF, região e Brasil',
      filters: ['imunobiológico', 'período', 'território'],
      automatedIntegration: false
    }
  ]
  const checked = await Promise.all(reports.map(async report => {
    try {
      const response = await fetch(report.url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(10000) })
      return { ...report, reachable: response.ok, httpStatus: response.status, checkedAt: new Date().toISOString() }
    } catch (error) {
      return { ...report, reachable: false, error: error.cause?.code || error.message, checkedAt: new Date().toISOString() }
    }
  }))
  res.json({
    status: 'ok',
    source: 'Ministério da Saúde / DATASUS',
    note: 'Relatórios públicos confirmados como fontes agregadas. A consulta automatizada ainda depende de validar o protocolo de submissão dos formulários JSF/Tabnet; nenhum total é estimado.',
    reports: checked
  })
})

app.get('/api/sources/connectivity', async (_req, res) => {
  const probes = [
    { name: 'demas-api', url: officialBase + '/' },
    { name: 'demas-legacy-root', url: 'https://covid-insumos.saude.gov.br/' },
    { name: 'demas-legacy-pni-2026', url: 'https://covid-insumos.saude.gov.br/vacinacao/doses-aplicadas-pni-2026' },
    { name: 'sipni-doses-mensais', url: 'https://sipni.datasus.gov.br/si-pni-web/faces/relatorio/consolidado/dosesAplicadasMensal.jsf' },
    { name: 'sipni-cobertura-influenza', url: 'https://sipni.datasus.gov.br/si-pni-web/faces/relatorio/consolidado/coberturaVacinalCampanhaInfluenza.jsf' },
    { name: 'portal-ckan-dengue', url: 'https://dadosabertos.saude.gov.br/api/3/action/package_show?id=arboviroses-dengue' },
    { name: 'sinan-zika-parquet-2026', url: 'https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SINAN/Zikavirus/parquet/ZIKABR26.parquet.zip' },
    { name: 'sinan-dengue-parquet-2026', url: 'https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SINAN/Dengue/parquet/DENGBR26.parquet.zip' },
    { name: 'sinan-chikungunya-parquet-2026', url: 'https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SINAN/Chikungunya/parquet/CHIKBR26.parquet.zip' }
  ]
  const results = await Promise.all(probes.map(async probe => {
    try {
      const response = await fetch(probe.url, { method: 'HEAD', signal: AbortSignal.timeout(10000) })
      return {
        name: probe.name,
        status: response.status,
        ok: response.ok,
        contentType: response.headers.get('content-type'),
        contentLength: response.headers.get('content-length')
      }
    } catch (error) {
      return { name: probe.name, ok: false, error: error.cause?.code || error.message }
    }
  }))
  res.json({ status: 'ok', checkedAt: new Date().toISOString(), results })
})

app.get('/api/sources/catalog', (_req, res) => res.json({
  source: 'Ministério da Saúde — DEMAS / API de Dados Abertos',
  documentation: officialBase,
  swagger: officialBase + '/static/swagger.json',
  endpoints: Object.entries(sourceRoutes).map(([disease, path]) => ({ disease, path })),
  vaccination: [2020,2021,2022,2023,2024,2025,2026].map(year => ({ year, path: '/vacinacao/doses-aplicadas-pni-' + year })),
  note: 'A documentação publica esses recursos. Os parâmetros e campos de resposta devem ser lidos do Swagger antes de consolidar indicadores.'
}))

app.get('/api/sources/swagger', async (_req, res) => {
  try {
    const swagger = await fetchOfficial('/static/swagger.json')
    res.json({ status: 'ok', source: officialBase + '/static/swagger.json', data: swagger })
  } catch (error) { sourceError(res, error) }
})

// Extrai do Swagger somente os metadados das rotas usadas pelo painel.
app.get('/api/sources/metadata', async (_req, res) => {
  try {
    const swagger = await fetchOfficial('/static/swagger.json')
    const wanted = [
      ...Object.entries(sourceRoutes).map(([disease, path]) => ({ key: disease, path })),
      ...[2020,2021,2022,2023,2024,2025,2026].map(year => ({ key: 'vaccination-' + year, path: '/vacinacao/doses-aplicadas-pni-' + year }))
    ]
    const operations = wanted.map(item => {
      const operation = swagger.paths?.[item.path]?.get
      if (!operation) return { ...item, availableInSwagger: false, parameters: [], responses: {} }
      return {
        ...item,
        availableInSwagger: true,
        operationId: operation.operationId || null,
        summary: operation.summary || operation.description || null,
        parameters: (operation.parameters || []).map(parameter => ({
          name: parameter.name,
          in: parameter.in,
          required: Boolean(parameter.required),
          type: parameter.type || parameter.schema?.type || null,
          format: parameter.format || parameter.schema?.format || null,
          description: parameter.description || null,
          enum: parameter.enum || null
        })),
        responses: Object.fromEntries(Object.entries(operation.responses || {}).map(([code, response]) => [code, {
          description: response.description || null,
          schema: response.schema || null
        }]))
      }
    })
    res.json({
      status: 'ok',
      source: officialBase + '/static/swagger.json',
      swaggerVersion: swagger.swagger || swagger.openapi || null,
      info: swagger.info || {},
      operations
    })
  } catch (error) { sourceError(res, error) }
})

app.get('/api/sources/arboviroses/:disease', async (req, res) => {
  const disease = String(req.params.disease || '').toLowerCase()
  const path = sourceRoutes[disease]
  if (!path) return res.status(400).json({ status: 'error', message: 'Agravo não disponível no catálogo da integração.' })
  try {
    const data = await fetchOfficial(path)
    res.json({ status: 'ok', source: officialBase + path, disease, data })
  } catch (error) { sourceError(res, error) }
})

app.get('/api/sources/vaccination/:year', async (req, res) => {
  const year = Number(req.params.year)
  if (!Number.isInteger(year) || year < 2020 || year > 2026) return res.status(400).json({ status: 'error', message: 'Ano de vacinação fora do catálogo disponível (2020–2026).' })
  const path = '/vacinacao/doses-aplicadas-pni-' + year
  try {
    const data = await fetchOfficial(path)
    res.json({ status: 'ok', source: officialBase + path, year, data })
  } catch (error) { sourceError(res, error) }
})

app.get('/api/sources/sinan/catalog', (_req, res) => res.json({
  status: 'ok',
  source: 'Ministério da Saúde — Portal de Dados Abertos do SUS / SINAN',
  period: { from: 2010, to: 2026 },
  diseases: Object.entries(sinanParquetConfig).map(([key, config]) => ({
    key,
    firstYear: config.firstYear,
    lastYear: 2026,
    historicalFormat: 'CSV ZIP',
    recentFormat: 'Parquet ZIP'
  })),
  note: 'Os anos anteriores ao início da série de cada agravo não são considerados como zero. Dados preliminares e revisões do Ministério da Saúde podem alterar os totais.'
}))

app.get('/api/indicators', async (req, res) => {
  // SINAN pode exigir leitura de arquivos anuais grandes; nunca deixe o navegador
  // aguardando indefinidamente sem uma resposta controlada.
  res.setTimeout(240000, () => {
    if (!res.headersSent) {
      console.error('[sinan] Consulta excedeu 240 segundos; encerrando resposta.')
      res.status(504).json({ status: 'processing_timeout', message: 'A leitura da base SINAN excedeu 4 minutos. Tente novamente em instantes; bases já processadas ficam em cache enquanto a instância estiver ativa.' })
    }
  })
  const startedAt = Date.now()
  const state = String(req.query.state || '').toUpperCase()
  const municipality = String(req.query.municipality || '').replace(/\D/g, '')
  const disease = String(req.query.disease || 'Todas as doenças')
  const year = Number(req.query.year || 2026)
  if (!states.some(([code]) => code === state)) return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  if (municipality && municipality.length !== 6 && municipality.length !== 7) return res.status(400).json({ status: 'error', message: 'O município deve ser enviado com o código IBGE de 6 ou 7 dígitos.' })
  if (!Number.isInteger(year) || year < 2010 || year > 2026) return res.status(400).json({ status: 'error', message: 'Ano fora do período integrado (2010–2026).' })

  const diseaseMap = {
    'Todas as doenças': ['dengue','chikungunya','zika'],
    'Dengue': ['dengue'],
    'Chikungunya': ['chikungunya'],
    'Zika': ['zika']
  }
  const mappedDiseases = diseaseMap[disease]
  if (!mappedDiseases) return res.status(501).json({
    status: 'mapping_pending',
    query: { state, municipality: municipality || null, disease, year },
    totals: null,
    series: [],
    message: 'Este agravo ainda não possui uma base SINAN integrada. No momento, a integração real contempla dengue, chikungunya e zika.'
  })
  const selectedDiseases = mappedDiseases.filter(key => year >= sinanParquetConfig[key].firstYear)
  if (disease !== 'Todas as doenças' && selectedDiseases.length === 0) {
    const firstYear = sinanParquetConfig[mappedDiseases[0]]?.firstYear
    return res.status(400).json({ status: 'error', message: disease + ' possui dados integrados a partir de ' + firstYear + '.' })
  }

  try {
    const stateCode = ibgeStateCodes[state]
    const municipalityCode = municipality ? municipality.slice(0, 6) : null
    const combined = emptyAggregate()
    const sources = []
    for (const selectedDisease of selectedDiseases) {
      console.info('[sinan] Iniciando agregação', { disease: selectedDisease, year, state, municipality: municipality || null })
      const dataset = await loadSinanAggregate(selectedDisease, year)
      console.info('[sinan] Agregação concluída', { disease: selectedDisease, year, records: dataset.sourceRecordCount, elapsedMs: Date.now() - startedAt })
      const bucket = municipalityCode
        ? dataset.byMunicipality.get(municipalityCode)
        : dataset.byState.get(stateCode)
      sources.push({ disease: selectedDisease, url: dataset.source, format: dataset.sourceFormat, updatedAt: dataset.sourceUpdatedAt })
      if (!bucket) continue
      combined.cases += bucket.cases
      combined.deaths += bucket.deaths
      combined.deathsUnderInvestigation += bucket.deathsUnderInvestigation
      for (const code of bucket.municipalities) combined.municipalities.add(code)
      for (const [period, values] of bucket.months) {
        const current = combined.months.get(period) || { cases: 0, deaths: 0 }
        current.cases += values.cases
        current.deaths += values.deaths
        combined.months.set(period, current)
      }
    }
    const series = [...combined.months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([period, values]) => ({ period, ...values }))
    const persisted = await persistIndicatorQuery({
      disease, state, municipality: municipality || null, year,
      totals: { cases: combined.cases, deaths: combined.deaths, deathsUnderInvestigation: combined.deathsUnderInvestigation, municipalities: combined.municipalities.size },
      sources, seriesCount: series.length
    })
    console.info('[sinan] Consulta finalizada', { disease, state, year, cases: combined.cases, deaths: combined.deaths, persisted, elapsedMs: Date.now() - startedAt })
    res.json({
      status: 'ok',
      source: 'Ministério da Saúde — SINAN, arquivos anuais CSV e Parquet do Portal de Dados Abertos do SUS',
      sourceUpdatedAt: sources.map(item => item.updatedAt).sort().at(-1) || null,
      query: { state, municipality: municipality || null, disease, year },
      totals: {
        cases: combined.cases,
        deaths: combined.deaths,
        deathsUnderInvestigation: combined.deathsUnderInvestigation,
        vaccinations: null,
        municipalities: combined.municipalities.size
      },
      series,
      persistence: { enabled: isDatabaseConfigured(), saved: persisted },
      methodology: {
        cases: 'Casos prováveis: notificações suspeitas não descartadas, conforme a nota metodológica de cada conjunto SINAN.',
        territory: 'Município e UF de residência (SG_UF e ID_MN_RESI), não local de notificação.',
        deaths: 'Óbitos pelo agravo (EVOLUCAO=2); óbitos em investigação (EVOLUCAO=4) são apresentados separadamente.',
        diseasesIncluded: selectedDiseases,
        sources
      },
      message: municipalityCode ? 'Indicadores do município selecionado.' : 'Indicadores agregados para os municípios do estado selecionado.'
    })
  } catch (error) {
    console.error('[sinan] Falha na consulta', { disease, state, year, elapsedMs: Date.now() - startedAt, message: error.message, cause: error.cause?.code || null })
    if (!res.headersSent) res.status(error.name === 'TimeoutError' ? 504 : 502).json({ status: error.name === 'TimeoutError' ? 'source_timeout' : 'source_unavailable', message: 'Não foi possível concluir a leitura da base SINAN para este recorte.', detail: error.message, elapsedMs: Date.now() - startedAt })
  }
})

app.get('/api/compare', async (req, res) => {
  const type = String(req.query.type || 'state')
  const a = String(req.query.a || '')
  const b = String(req.query.b || '')
  const disease = String(req.query.disease || 'Todas as doenças')
  const year = Number(req.query.year || 2026)
  const diseaseMap = {
    'Todas as doenças': ['dengue','chikungunya','zika'],
    'Dengue': ['dengue'],
    'Chikungunya': ['chikungunya'],
    'Zika': ['zika']
  }
  const selectedDiseases = diseaseMap[disease]
  if (!selectedDiseases) return res.status(501).json({ status: 'mapping_pending', data: [], message: 'A comparação ainda não está disponível para este agravo.' })
  if (!['state','municipality'].includes(type)) return res.status(400).json({ status: 'error', message: 'Tipo de comparação inválido.' })
  if (type === 'state' && (!states.some(([uf]) => uf === a.toUpperCase()) || !states.some(([uf]) => uf === b.toUpperCase()))) {
    return res.status(400).json({ status: 'error', message: 'Selecione duas UFs válidas.' })
  }
  if (type === 'municipality' && (![a,b].every(code => /^\d{6,7}$/.test(code)))) {
    return res.status(400).json({ status: 'error', message: 'Selecione dois códigos IBGE de município válidos.' })
  }
  if (a === b) return res.status(400).json({ status: 'error', message: 'Selecione dois territórios diferentes para comparar.' })
  if (!Number.isInteger(year) || year < 2010 || year > 2026) return res.status(400).json({ status: 'error', message: 'Ano fora do período integrado (2010–2026).' })
  const availableDiseases = selectedDiseases.filter(key => year >= sinanParquetConfig[key].firstYear)
  if (disease !== 'Todas as doenças' && availableDiseases.length === 0) {
    const firstYear = sinanParquetConfig[selectedDiseases[0]]?.firstYear
    return res.status(400).json({ status: 'error', message: disease + ' possui dados integrados a partir de ' + firstYear + '.' })
  }

  try {
    const comparisons = []
    for (const territory of [a,b]) {
      const total = { cases: 0, deaths: 0, deathsUnderInvestigation: 0, municipalities: new Set() }
      const sources = []
      for (const selectedDisease of availableDiseases) {
        const dataset = await loadSinanAggregate(selectedDisease, year)
        const key = type === 'state' ? ibgeStateCodes[territory.toUpperCase()] : territory.slice(0,6)
        const bucket = type === 'state' ? dataset.byState.get(key) : dataset.byMunicipality.get(key)
        sources.push({ disease: selectedDisease, url: dataset.source, format: dataset.sourceFormat, updatedAt: dataset.sourceUpdatedAt })
        if (!bucket) continue
        total.cases += bucket.cases
        total.deaths += bucket.deaths
        total.deathsUnderInvestigation += bucket.deathsUnderInvestigation
        for (const code of bucket.municipalities) total.municipalities.add(code)
      }
      comparisons.push({
        territory,
        type,
        totals: {
          cases: total.cases,
          deaths: total.deaths,
          deathsUnderInvestigation: total.deathsUnderInvestigation,
          municipalities: total.municipalities.size
        },
        sources
      })
    }
    res.json({ status: 'ok', type, disease, year, diseasesIncluded: availableDiseases, data: comparisons })
  } catch (error) {
    res.status(502).json({ status: 'source_unavailable', message: 'Não foi possível carregar as bases SINAN para a comparação.', detail: error.message })
  }
})

app.listen(port, () => console.log('Saúde em Dados API ouvindo na porta ' + port))