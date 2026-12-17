import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

let child
let baseUrl

before(async () => {
  const portServer = createServer()
  await new Promise((resolveListen, reject) => {
    portServer.once('error', reject)
    portServer.listen(0, '127.0.0.1', resolveListen)
  })
  const { port } = portServer.address()
  await new Promise(resolveClose => portServer.close(resolveClose))

  baseUrl = 'http://127.0.0.1:' + port
  child = spawn(process.execPath, ['src/server.js'], {
    cwd: resolve(fileURLToPath(new URL('..', import.meta.url))),
    env: { ...process.env, PORT: String(port), FRONTEND_ORIGIN: 'http://localhost:5173' },
    stdio: 'ignore'
  })

  let ready = false
  for (let attempt = 0; attempt < 40; attempt++) {
    if (child.exitCode !== null) throw new Error('Backend encerrou antes de iniciar.')
    try {
      const response = await fetch(baseUrl + '/api/health')
      if (response.ok) { ready = true; break }
    } catch {}
    await new Promise(resolveWait => setTimeout(resolveWait, 250))
  }
  assert.equal(ready, true, 'Backend não iniciou dentro do tempo esperado.')
})

after(() => {
  if (child && child.exitCode === null) child.kill('SIGTERM')
})

test('health informa serviço ativo', async () => {
  const response = await fetch(baseUrl + '/api/health')
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.status, 'ok')
  assert.equal(body.service, 'Saúde em Dados API')
})

test('histórico informa quando o banco não está configurado', async () => {
  if (process.env.DATABASE_URL) return
  const response = await fetch(baseUrl + '/api/history')
  const body = await response.json()
  assert.equal(response.status, 503)
  assert.equal(body.status, 'database_not_configured')
})

test('catálogo lista as rotas oficiais de arboviroses e vacinação', async () => {
  const response = await fetch(baseUrl + '/api/sources/catalog')
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.ok(body.endpoints.some(item => item.disease === 'dengue'))
  assert.ok(body.endpoints.some(item => item.disease === 'zika'))
  assert.equal(body.vaccination.length, 7)
})

test('lista as 27 unidades federativas', async () => {
  const response = await fetch(baseUrl + '/api/territories/states')
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.data.length, 27)
  assert.equal(new Set(body.data.map(item => item.uf)).size, 27)
})

test('rejeita UF inválida ao consultar municípios', async () => {
  const response = await fetch(baseUrl + '/api/territories/municipalities?state=XX')
  assert.equal(response.status, 400)
})

test('rejeita agravo fora do catálogo', async () => {
  const response = await fetch(baseUrl + '/api/sources/arboviroses/inexistente')
  assert.equal(response.status, 400)
})

test('rejeita ano de vacinação fora do catálogo', async () => {
  const response = await fetch(baseUrl + '/api/sources/vaccination/2019')
  assert.equal(response.status, 400)
})

test('não executa agregação sem UF válida', async () => {
  const response = await fetch(baseUrl + '/api/indicators')
  assert.equal(response.status, 400)
})

test('não compara regiões sem duas UFs válidas', async () => {
  const response = await fetch(baseUrl + '/api/compare?a=BA&b=XX')
  assert.equal(response.status, 400)
})

test('rejeita UF inválida ao solicitar malha territorial', async () => {
  const response = await fetch(baseUrl + '/api/territories/map?state=XX')
  assert.equal(response.status, 400)
})

test('carrega a malha municipal oficial da Bahia no IBGE', { timeout: 30000 }, async (t) => {
  const response = await fetch(baseUrl + '/api/territories/map?state=BA')
  const body = await response.json()
  if (response.status === 502) {
    console.log('IBGE_MUNICIPAL_MAP_UNAVAILABLE=' + JSON.stringify({ message: body.message, detail: body.detail }))
    t.skip('O serviço externo do IBGE está temporariamente indisponível neste runner.')
    return
  }
  assert.equal(response.status, 200, body.message || body.detail || 'Falha ao consultar malha do IBGE')
  assert.equal(body.data?.type, 'FeatureCollection')
  assert.ok(body.data.features.length > 0)
})

test('documentação Swagger do DEMAS fornece metadados das rotas', { timeout: 30000 }, async (t) => {
  const response = await fetch(baseUrl + '/api/sources/metadata')
  const body = await response.json()
  if (!response.ok) {
    console.log('DEMAS_SWAGGER_UNAVAILABLE=' + JSON.stringify({ status: response.status, message: body.message, cause: body.cause }))
    t.skip('A origem DEMAS não está acessível neste runner; os endpoints agregados permanecem pendentes.')
    return
  }
  assert.ok(Array.isArray(body.operations))
  assert.ok(body.operations.some(item => item.key === 'dengue' && item.availableInSwagger))
  console.log('DEMAS_METADATA_FOR_MAPPING=' + JSON.stringify(body.operations))
})

test('carrega o mapa oficial das unidades federativas do Brasil', { timeout: 30000 }, async (t) => {
  const response = await fetch(baseUrl + '/api/territories/map')
  const body = await response.json()
  if (response.status === 502) {
    console.log('IBGE_STATE_MAP_UNAVAILABLE=' + JSON.stringify({ message: body.message, detail: body.detail }))
    t.skip('O serviço externo do IBGE está temporariamente indisponível neste runner.')
    return
  }
  assert.equal(response.status, 200, body.message || body.detail || 'Falha ao consultar malha nacional do IBGE')
  assert.equal(body.data?.type, 'FeatureCollection')
  assert.ok(body.data.features.length >= 27)
})

test('diagnostica os endereços oficiais alternativos do DEMAS', { timeout: 45000 }, async () => {
  const urls = [
    'https://apidadosabertos.saude.gov.br/v1/',
    'https://apidadosabertos.saude.gov.br/v1/static/swagger.json',
    'https://apidadosabertos.saude.gov.br/v1/swagger.json',
    'https://apidadosabertos.saude.gov.br/v1/arboviroses/dengue',
    'https://covid-insumos.saude.gov.br/static/swagger.json'
  ]
  const results = []
  for (const url of urls) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(4000) })
      const contentType = response.headers.get('content-type')
      const sample = (await response.text()).slice(0, 160)
      results.push({ url, status: response.status, contentType, sample })
    } catch (error) {
      results.push({ url, error: error.cause?.code || error.message })
    }
  }
  console.log('DEMAS_ENDPOINT_DIAGNOSTICS=' + JSON.stringify(results))
})


test('rejeita parâmetros inválidos na consulta recente do SI-PNI', async () => {
  const invalidYear = await fetch(baseUrl + '/api/vaccination/recent?year=2019&month=11&state=BA')
  assert.equal(invalidYear.status, 400)
  const invalidMonth = await fetch(baseUrl + '/api/vaccination/recent?year=2026&month=13&state=BA')
  assert.equal(invalidMonth.status, 400)
  const invalidState = await fetch(baseUrl + '/api/vaccination/recent?year=2026&month=11&state=XX')
  assert.equal(invalidState.status, 400)
  const invalidMunicipality = await fetch(baseUrl + '/api/vaccination/recent?year=2026&month=11&state=BA&municipality=12')
  assert.equal(invalidMunicipality.status, 400)
})

test('rejeita parâmetros inválidos na disponibilidade mensal do SI-PNI', async () => {
  const invalidYear = await fetch(baseUrl + '/api/vaccination/recent/availability?year=2019&state=BA')
  assert.equal(invalidYear.status, 400)
  const invalidState = await fetch(baseUrl + '/api/vaccination/recent/availability?year=2026&state=XX')
  assert.equal(invalidState.status, 400)
})

test('publica a referência oficial de cobertura vacinal por residência sem inventar percentuais', async () => {
  const response = await fetch(baseUrl + '/api/vaccination/residence/source')
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.status, 'reference_only')
  assert.equal(body.territorialBasis, 'residence')
  assert.equal(body.automatedIntegration, false)
  assert.match(body.officialDashboard, /COBERTURA_RESIDENCIA/)
  assert.ok(body.methodology.denominator.includes('SINASC'))
})


test('catálogo SINAN informa cobertura histórica por agravo', async () => {
  const response = await fetch(baseUrl + '/api/sources/sinan/catalog')
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.deepEqual(body.period, { from: 2010, to: 2026 })
  assert.equal(body.diseases.find(item => item.key === 'dengue').firstYear, 2010)
  assert.equal(body.diseases.find(item => item.key === 'chikungunya').firstYear, 2014)
  assert.equal(body.diseases.find(item => item.key === 'zika').firstYear, 2015)
})

test('rejeita ano epidemiológico fora de 2010–2026', async () => {
  const oldYear = await fetch(baseUrl + '/api/indicators?state=BA&year=2009')
  const futureYear = await fetch(baseUrl + '/api/indicators?state=BA&year=2027')
  assert.equal(oldYear.status, 400)
  assert.equal(futureYear.status, 400)
})

test('não trata anos anteriores ao início de chikungunya como zero', async () => {
  const response = await fetch(baseUrl + '/api/indicators?state=BA&disease=Chikungunya&year=2010')
  const body = await response.json()
  assert.equal(response.status, 400)
  assert.match(body.message, /2014/)

  const comparison = await fetch(baseUrl + '/api/compare?type=state&a=BA&b=SP&disease=Chikungunya&year=2010')
  const comparisonBody = await comparison.json()
  assert.equal(comparison.status, 400)
  assert.match(comparisonBody.message, /2014/)
})
