import 'dotenv/config'
import express from 'express'
import cors from 'cors'

const app = express()
const port = process.env.PORT || 3333
const officialBase = (process.env.MINISTERIO_API_BASE || 'https://covid-insumos.saude.gov.br').replace(/\/$/, '')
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

app.get('/api/health', (_req, res) => res.json({
  status: 'ok',
  service: 'Saúde em Dados API',
  sources: { ministerio: officialBase, ibge: 'https://servicodados.ibge.gov.br/api/v1/localidades' },
  timestamp: new Date().toISOString()
}))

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
const sinanParquetSources = {
  dengue: 'https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SINAN/Dengue/parquet/DENGBR26.parquet.zip',
  chikungunya: 'https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SINAN/Chikungunya/parquet/CHIKBR26.parquet.zip',
  zika: 'https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/SINAN/Zikavirus/parquet/ZIKABR26.parquet.zip'
}

async function inspectSinanParquet(disease) {
  const url = sinanParquetSources[disease]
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
  if (!sinanParquetSources[disease]) return res.status(400).json({ status: 'error', message: 'Agravo sem arquivo SINAN Parquet cadastrado.' })
  try {
    const data = await inspectSinanParquet(disease)
    res.json({ status: 'ok', disease, year: 2026, data })
  } catch (error) {
    res.status(502).json({ status: 'source_unavailable', message: error.message, source: sinanParquetSources[disease], cause: error.cause?.code || null })
  }
})

app.get('/api/sources/connectivity', async (_req, res) => {
  const probes = [
    { name: 'demas-api', url: officialBase + '/' },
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

app.get('/api/indicators', async (req, res) => {
  const { state, municipality, disease = 'Todas as doenças', year = 'Todos os anos' } = req.query
  if (!states.some(([code]) => code === String(state || '').toUpperCase())) return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  res.status(501).json({
    status: 'mapping_pending',
    source: officialBase,
    query: { state, municipality: municipality || null, disease, year },
    totals: null,
    series: [],
    message: 'Os recursos oficiais foram catalogados e já possuem rotas de consulta no backend. A consolidação por UF, município e período depende do mapeamento dos parâmetros e campos definidos no Swagger; nenhum indicador foi inventado.'
  })
})

app.get('/api/compare', async (req, res) => {
  const { a, b, disease = 'Todas as doenças', year = 'Todos os anos' } = req.query
  const valid = code => states.some(([uf]) => uf === String(code || '').toUpperCase())
  if (!valid(a) || !valid(b)) return res.status(400).json({ status: 'error', message: 'Selecione duas UFs válidas.' })
  res.status(501).json({ status: 'mapping_pending', comparison: { a, b, disease, year }, data: [], message: 'A comparação depende da normalização dos campos territoriais e epidemiológicos da fonte oficial.' })
})

app.listen(port, () => console.log('Saúde em Dados API ouvindo na porta ' + port))
