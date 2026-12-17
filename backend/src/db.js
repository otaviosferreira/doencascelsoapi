import pg from 'pg'

const { Pool } = pg
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ssl: { rejectUnauthorized: false }
}) : null

export function isDatabaseConfigured() { return Boolean(pool) }

export async function checkDatabase() {
  if (!pool) return { configured: false, connected: false }
  try { await pool.query('SELECT 1'); return { configured: true, connected: true } }
  catch (error) { return { configured: true, connected: false, error: error.code || 'DATABASE_CONNECTION_FAILED' } }
}

export async function persistIndicatorQuery({ disease, state, municipality, year, totals, sources, seriesCount }) {
  if (!pool) return false
  const catalog = {
    dengue: ['dengue', 'Dengue'],
    chikungunya: ['chikungunya', 'Chikungunya'],
    zika: ['zika', 'Zika'],
    'Todas as doenças': ['todas-as-doencas', 'Todas as doenças']
  }
  const selected = catalog[disease]
  if (!selected) return false
  const endpoint = '/api/indicators?disease=' + encodeURIComponent(disease)
  const params = { disease, state, municipality: municipality || null, year, sources, seriesCount }
  const sourceUrl = sources?.[0]?.url || 'https://dadosabertos.saude.gov.br/'
  const summary = { totals, seriesCount, diseasesIncluded: sources?.map(item => item.disease) || [], sources }
  let client
  try {
    client = await pool.connect()
    await client.query('BEGIN')
    const diseaseResult = await client.query(
      "INSERT INTO public.doencas (slug, nome, categoria, endpoint_api, parametros_aceitos, ativo) VALUES ($1, $2, 'Arboviroses', $3, ARRAY['state','municipality','year']::text[], true) ON CONFLICT (slug) DO UPDATE SET nome=EXCLUDED.nome, endpoint_api=EXCLUDED.endpoint_api, parametros_aceitos=EXCLUDED.parametros_aceitos, ativo=true, updated_at=now() RETURNING id",
      [selected[0], selected[1], endpoint]
    )
    const consultation = await client.query(
      "INSERT INTO public.consultas (doenca_id, uf, municipio, ano, quantidade_registros, parametros, fonte, url_fonte, periodo_referencia) VALUES ($1,$2,$3,$4,$5,$6::jsonb,'Ministério da Saúde — SINAN',$7,$8) RETURNING id",
      [diseaseResult.rows[0].id, state, municipality || null, year, Number.isSafeInteger(totals?.cases) ? totals.cases : null, JSON.stringify(params), sourceUrl, String(year)]
    )
    await client.query(
      'INSERT INTO public.historico_consultas (consulta_id, parametros, resultado_resumido, status_origem) VALUES ($1,$2::jsonb,$3::jsonb,200)',
      [consultation.rows[0].id, JSON.stringify(params), JSON.stringify(summary)]
    )
    await client.query('COMMIT')
    return true
  } catch (error) {
    if (client) { try { await client.query('ROLLBACK') } catch {} }
    console.error('[database] Falha ao persistir consulta:', error.code || error.message)
    return false
  } finally { client?.release() }
}

export async function listRecentQueries(limit = 30) {
  if (!pool) throw new Error('DATABASE_NOT_CONFIGURED')
  const safeLimit = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 30))
  const result = await pool.query(
    'SELECT c.id, d.nome AS doenca, c.uf, c.municipio, c.ano, c.quantidade_registros, c.periodo_referencia, c.fonte, c.created_at, h.resultado_resumido FROM public.consultas c JOIN public.doencas d ON d.id=c.doenca_id LEFT JOIN LATERAL (SELECT resultado_resumido FROM public.historico_consultas WHERE consulta_id=c.id ORDER BY created_at DESC LIMIT 1) h ON true ORDER BY c.created_at DESC LIMIT $1',
    [safeLimit]
  )
  return result.rows
}

let sinanCacheTableReady
async function ensureSinanCacheTable() {
  if (!pool) return false
  if (!sinanCacheTableReady) {
    sinanCacheTableReady = pool.query(`
      CREATE TABLE IF NOT EXISTS public.sinan_agregados_cache (
        cache_key text PRIMARY KEY,
        payload jsonb NOT NULL,
        source_updated_at text,
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `).then(() => true).catch(error => {
      sinanCacheTableReady = null
      throw error
    })
  }
  return sinanCacheTableReady
}

export async function getSinanAggregateCache(cacheKey) {
  if (!pool) return null
  try {
    await ensureSinanCacheTable()
    const result = await pool.query(
      'SELECT payload FROM public.sinan_agregados_cache WHERE cache_key=$1 AND updated_at > now() - interval \'30 days\'',
      [cacheKey]
    )
    return result.rows[0]?.payload || null
  } catch (error) {
    console.warn('[database] Cache SINAN indisponível para leitura:', error.code || error.message)
    return null
  }
}

export async function saveSinanAggregateCache(cacheKey, payload, sourceUpdatedAt) {
  if (!pool) return false
  try {
    await ensureSinanCacheTable()
    await pool.query(
      'INSERT INTO public.sinan_agregados_cache (cache_key,payload,source_updated_at,updated_at) VALUES ($1,$2::jsonb,$3,now()) ON CONFLICT (cache_key) DO UPDATE SET payload=EXCLUDED.payload, source_updated_at=EXCLUDED.source_updated_at, updated_at=now()',
      [cacheKey, JSON.stringify(payload), sourceUpdatedAt || null]
    )
    return true
  } catch (error) {
    console.warn('[database] Cache SINAN indisponível para gravação:', error.code || error.message)
    return false
  }
}

