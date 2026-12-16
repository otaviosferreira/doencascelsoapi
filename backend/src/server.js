import 'dotenv/config'
import express from 'express'
import cors from 'cors'

const app = express()
const port = process.env.PORT || 3333
const officialBase = (process.env.MINISTERIO_API_BASE || 'https://apidadosabertos.saude.gov.br/v1').replace(/\/$/, '')

app.use(cors({ origin: process.env.FRONTEND_ORIGIN?.split(',') || true }))
app.use(express.json())

const states = [
  ['AC','Acre'],['AL','Alagoas'],['AP','Amapá'],['AM','Amazonas'],['BA','Bahia'],['CE','Ceará'],['DF','Distrito Federal'],['ES','Espírito Santo'],['GO','Goiás'],['MA','Maranhão'],['MT','Mato Grosso'],['MS','Mato Grosso do Sul'],['MG','Minas Gerais'],['PA','Pará'],['PB','Paraíba'],['PR','Paraná'],['PE','Pernambuco'],['PI','Piauí'],['RJ','Rio de Janeiro'],['RN','Rio Grande do Norte'],['RS','Rio Grande do Sul'],['RO','Rondônia'],['RR','Roraima'],['SC','Santa Catarina'],['SP','São Paulo'],['SE','Sergipe'],['TO','Tocantins']
]

app.get('/api/health', (_req, res) => res.json({ status: 'ok', service: 'Saúde em Dados API', timestamp: new Date().toISOString() }))
app.get('/api/territories/states', (_req, res) => res.json({ data: states.map(([uf, name]) => ({ uf, name })) }))

app.get('/api/territories/municipalities', async (req, res) => {
  const uf = String(req.query.state || '').toUpperCase()
  if (!states.some(([code]) => code === uf)) return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  try {
    const response = await fetch('https://servicodados.ibge.gov.br/api/v1/localidades/estados/' + uf + '/municipios')
    if (!response.ok) throw new Error('IBGE respondeu com HTTP ' + response.status)
    const data = await response.json()
    res.json({ status: 'ok', data: data.map(item => ({ id: item.id, name: item.nome })).sort((a,b) => a.name.localeCompare(b.name, 'pt-BR')) })
  } catch (error) {
    res.status(502).json({ status: 'unavailable', data: [], message: 'Não foi possível carregar os municípios do IBGE.', detail: error.message })
  }
})

app.get('/api/indicators', async (req, res) => {
  const { state, municipality, disease = 'Todas as doenças', year = 'Todos os anos' } = req.query
  if (!states.some(([code]) => code === String(state || '').toUpperCase())) return res.status(400).json({ status: 'error', message: 'Informe uma UF brasileira válida.' })
  // Endpoint e parâmetros específicos variam conforme o conjunto de dados oficial.
  // Não inventamos totais: até mapear o recurso correto, a API retorna estado explícito de integração pendente.
  res.status(503).json({
    status: 'source_not_configured',
    source: officialBase,
    query: { state, municipality: municipality || null, disease, year },
    totals: null,
    series: [],
    message: 'A consulta territorial está validada, mas o recurso oficial de indicadores ainda precisa ser vinculado ao conjunto de dados correspondente. Nenhum número fictício foi exibido.'
  })
})

app.get('/api/compare', async (req, res) => {
  const { a, b, disease = 'Todas as doenças', year = 'Todos os anos' } = req.query
  const valid = code => states.some(([uf]) => uf === String(code || '').toUpperCase())
  if (!valid(a) || !valid(b)) return res.status(400).json({ status: 'error', message: 'Selecione duas UFs válidas.' })
  res.status(503).json({ status: 'source_not_configured', comparison: { a, b, disease, year }, data: [], message: 'A comparação está pronta para receber os indicadores oficiais; os dados ainda não foram vinculados.' })
})

app.listen(port, () => console.log('Saúde em Dados API ouvindo na porta ' + port))