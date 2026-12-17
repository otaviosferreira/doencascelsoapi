import { useEffect, useState } from 'react'
import { Syringe, Search, Database, Info, MapPin } from 'lucide-react'

const historicalYears = Array.from({ length: 26 }, (_, index) => String(2019 - index))
const recentYears = Array.from({ length: 7 }, (_, index) => String(2020 + index))
const months = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'))
const formatNumber = value => Number(value || 0).toLocaleString('pt-BR')
const municipalityName = (code, municipalities) => {
  const normalized = String(code || '').replace(/\\D/g, '').slice(0, 6)
  return municipalities.find(item => String(item.id).slice(0, 6) === normalized)?.name || normalized
}

export default function VaccinationPanel({ api, state, municipality, municipalities }) {
  const [dataset, setDataset] = useState('doses')
  const [year, setYear] = useState('2019')
  const [vaccineCode, setVaccineCode] = useState('')
  const [doseCode, setDoseCode] = useState('')
  const [ageGroup, setAgeGroup] = useState('')
  const [month, setMonth] = useState('11')
  const [availableMonths, setAvailableMonths] = useState([])
  const [availabilityError, setAvailabilityError] = useState('')
  const [recentAvailable, setRecentAvailable] = useState(false)
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')


  useEffect(() => {
    const controller = new AbortController()
    fetch(api + '/vaccination/recent/availability?' + new URLSearchParams({ year: '2026', state }), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) return false
        const data = await response.json()
        return data.status === 'ok'
      })
      .then(setRecentAvailable)
      .catch(() => setRecentAvailable(false))
    return () => controller.abort()
  }, [api, state])

  useEffect(() => {
    if (dataset !== 'recent') {
      setAvailabilityError('')
      return
    }
    const controller = new AbortController()
    setAvailabilityError('')
    fetch(api + '/vaccination/recent/availability?' + new URLSearchParams({ year, state }), { signal: controller.signal })
      .then(async response => {
        const data = await response.json()
        if (!response.ok || data.status !== 'ok') throw new Error(data.message || 'Não foi possível listar os meses disponíveis.')
        return data
      })
      .then(data => {
        const nextMonths = data.availableMonths || []
        setAvailableMonths(nextMonths)
        if (nextMonths.length && !nextMonths.includes(month)) setMonth(nextMonths[nextMonths.length - 1])
      })
      .catch(error => {
        if (error.name !== 'AbortError') {
          setAvailableMonths([])
          setAvailabilityError(error.message || 'Falha ao consultar disponibilidade mensal.')
        }
      })
    return () => controller.abort()
  }, [api, dataset, year, state])

  async function consult() {
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const params = new URLSearchParams({ year, state })
      if (municipality) params.set('municipality', municipality)
      if (vaccineCode) params.set('vaccineCode', vaccineCode)
      if (dataset === 'recent') {
        params.set('month', month)
        if (doseCode) params.set('doseCode', doseCode)
      } else {
        params.set('dataset', dataset)
        if (doseCode) params.set('doseCode', doseCode)
        if (ageGroup) params.set('ageGroup', ageGroup)
      }
      const endpoint = dataset === 'recent' ? '/vaccination/recent?' : '/vaccination/historical?'
      const response = await fetch(api + endpoint + params)
      const data = await response.json()
      if (!response.ok || data.status !== 'ok') {
        throw new Error(data.message || 'Não foi possível consultar a série histórica.')
      }
      setResult(data)
    } catch (cause) {
      setError(cause.message || 'Falha ao consultar dados de vacinação.')
    } finally {
      setLoading(false)
    }
  }

  const selectedPlace = municipality
    ? municipalities.find(item => item.id === municipality)?.name || 'Município selecionado'
    : 'Todos os municípios de ' + state

  return <section className="content-card vaccination-panel">
    <div className="card-heading">
      <div>
        <span className="eyebrow">PROGRAMA NACIONAL DE IMUNIZAÇÕES · SI-PNI</span>
        <h2>Vacinação por município</h2>
        <p>Consulte a série agregada (1994–2019) e os registros mensais recentes (2020–2026).</p>
      </div>
      <span className="source-tag">DATASUS · SI-PNI</span>
    </div>

    <div className="history-notice">
      <Info size={17}/>
      <span>Os dados históricos de 1994–2019 são apresentados por município no SI-PNI. Para 2023–2026, consulte o painel oficial de cobertura por residência. Os registros de 2020–2026 são agrupados pelo município do estabelecimento de aplicação; não são diretamente comparáveis nem devem ser somados à série histórica.</span>
    </div>

    <div className="residence-coverage-card">
      <div>
        <span className="eyebrow">COBERTURA VACINAL · 2023–2026</span>
        <h3>Cobertura por município de residência</h3>
        <p>Consulte o painel oficial do Ministério da Saúde, que apresenta a cobertura por residência do cidadão. A integração automatizada ainda está em validação; por isso, os percentuais oficiais são consultados diretamente na fonte, sem estimativas locais.</p>
        <small>Fonte: RNDS · Ministério da Saúde · atualização mensal, com possível defasagem de até dois meses.</small>
      </div>
      <a href="https://infoms.saude.gov.br/extensions/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_COBERTURA_RESIDENCIA/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_COBERTURA_RESIDENCIA.html" target="_blank" rel="noreferrer">Abrir painel oficial <span aria-hidden="true">↗</span></a>
    </div>

    <div className="vaccination-controls">
      <label>Indicador
        <select value={dataset} onChange={event => { const next = event.target.value; setDataset(next); setYear(next === 'recent' ? '2026' : '2019'); setVaccineCode(''); setDoseCode(''); setAgeGroup(''); setResult(null) }}>
          <option value="doses">Doses aplicadas (1994–2019)</option>
          <option value="coverage">Cobertura vacinal (1994–2019)</option>
          <option value="recent" disabled={!recentAvailable}>Doses recentes (2020–2026){recentAvailable ? '' : ' · aguardando publicação da API'}</option>
        </select>
      </label>
      <label>Ano
        <select value={year} onChange={event => { setYear(event.target.value); setResult(null); setVaccineCode('') }}>
          {(dataset === 'recent' ? recentYears : historicalYears).map(item => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
      {dataset === 'recent' && <label>Mês
        <select value={month} onChange={event => { setMonth(event.target.value); setResult(null) }}>
          {(availableMonths.length ? availableMonths : months).map(item => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>}
      <label>Imunobiológico
        <select value={vaccineCode} onChange={event => setVaccineCode(event.target.value)}>
          <option value="">Todos os códigos</option>
          {(dataset === 'coverage' ? result?.vaccineOptions || [] : result?.vaccines || []).map(item => (
            <option key={item.code} value={item.code}>{item.name} · código {item.code}</option>
          ))}
        </select>
      </label>
      <label>Tipo de dose
        <select value={doseCode} onChange={event => setDoseCode(event.target.value)}>
          <option value="">Todos</option>
          {(result?.doseTypes || []).map(item => <option key={item.code} value={item.code}>{item.name} · {item.code}</option>)}
        </select>
      </label>
      {dataset !== 'recent' && <label>Faixa etária
        <select value={ageGroup} onChange={event => setAgeGroup(event.target.value)}>
          <option value="">Todas</option>
          {(result?.ageGroups || []).map(item => <option key={item.code} value={item.code}>{item.name} · {item.code}</option>)}
        </select>
      </label>}
      <button className="primary-button" onClick={consult} disabled={loading}>
        <Search size={16}/>{loading ? 'Consultando...' : 'Consultar vacinação'}
      </button>
    </div>

    <div className="selection-line"><MapPin size={14}/><span>{selectedPlace}</span><span className="separator">•</span><span>{year}</span><span className="separator">•</span><span>{dataset === 'doses' ? 'Doses aplicadas' : 'Cobertura vacinal'}</span></div>

    {availabilityError && dataset === 'recent' && <div className="compare-message">{availabilityError}</div>}
    {error && <div className="compare-message">{error}</div>}

    {result?.dataset === 'microdata' && <>
      <div className="history-notice"><Info size={17}/><span>Base territorial: município do estabelecimento de saúde onde a dose foi aplicada, não município de residência. Cada documento final único representa um registro de dose, não uma pessoa única.</span></div>
      <div className="history-metrics">
        <article><small>Registros de doses</small><strong>{formatNumber(result.summary.dosesApplied)}</strong></article>
        <article><small>Municípios de aplicação</small><strong>{formatNumber(result.summary.municipalities)}</strong></article>
        <article><small>Arquivos processados</small><strong>{formatNumber(result.summary.filesRead)}</strong></article>
      </div>
      <div className="history-grid">
        <div className="history-table-card"><h3>Doses por imunobiológico</h3><div className="data-table-wrap"><table className="data-table"><thead><tr><th>Imunobiológico</th><th>Código</th><th>Registros</th></tr></thead><tbody>{(result.vaccines || []).slice(0,30).map(item => <tr key={item.code}><td>{item.name}</td><td>{item.code}</td><td>{formatNumber(item.doses)}</td></tr>)}</tbody></table></div></div>
        <div className="history-table-card"><h3>Tipos de dose</h3><div className="data-table-wrap"><table className="data-table"><thead><tr><th>Tipo</th><th>Código</th><th>Registros</th></tr></thead><tbody>{(result.doseTypes || []).slice(0,20).map(item => <tr key={item.code}><td>{item.name}</td><td>{item.code}</td><td>{formatNumber(item.doses)}</td></tr>)}</tbody></table></div></div>
      </div>
      {!municipality && <div className="history-table-card"><h3>Municípios com mais aplicações</h3><div className="data-table-wrap"><table className="data-table"><thead><tr><th>Município do estabelecimento</th><th>Código IBGE</th><th>Registros</th></tr></thead><tbody>{(result.municipalities || []).slice(0,25).map(item => <tr key={item.municipalityCode}><td>{municipalityName(item.municipalityCode, municipalities)}</td><td>{item.municipalityCode}</td><td>{formatNumber(item.doses)}</td></tr>)}</tbody></table></div></div>}
    </>}

    {result?.dataset === 'doses' && <>
      <div className="history-metrics">
        <article><small>Doses aplicadas</small><strong>{formatNumber(result.summary.dosesApplied)}</strong></article>
        <article><small>Linhas agregadas</small><strong>{formatNumber(result.summary.sourceRows)}</strong></article>
        <article><small>Municípios com registros</small><strong>{formatNumber(result.summary.municipalities)}</strong></article>
      </div>
      <div className="history-grid">
        <div className="history-table-card">
          <h3>Doses por imunobiológico</h3>
          <div className="data-table-wrap"><table className="data-table">
            <thead><tr><th>Imunobiológico</th><th>Código</th><th>Doses</th></tr></thead>
            <tbody>{result.vaccines.slice(0, 30).map(item => <tr key={item.code}><td>{item.name}</td><td>{item.code}</td><td>{formatNumber(item.doses)}</td></tr>)}</tbody>
          </table></div>
          {!result.vaccines.length && <p className="history-empty">Nenhum registro encontrado com esses filtros.</p>}
        </div>
        <div className="history-table-card">
          <h3>Tipos de dose</h3>
          <div className="data-table-wrap"><table className="data-table">
            <thead><tr><th>Tipo</th><th>Código</th><th>Doses</th></tr></thead>
            <tbody>{result.doseTypes.slice(0, 20).map(item => <tr key={item.code}><td>{item.name}</td><td>{item.code}</td><td>{formatNumber(item.doses)}</td></tr>)}</tbody>
          </table></div>
        </div>
      </div>
      {!municipality && <div className="history-table-card">
        <h3>Municípios com maior quantidade de doses</h3>
        <div className="data-table-wrap"><table className="data-table">
          <thead><tr><th>Município</th><th>Código IBGE (6 dígitos)</th><th>Doses</th></tr></thead>
          <tbody>{result.municipalities.slice(0, 25).map(item => <tr key={item.municipalityCode}><td>{municipalityName(item.municipalityCode, municipalities)}</td><td>{item.municipalityCode}</td><td>{formatNumber(item.doses)}</td></tr>)}</tbody>
        </table></div>
      </div>}
    </>}

    {result?.dataset === 'coverage' && <>
      {!vaccineCode && <div className="history-empty">
        A série contém indicadores compostos por imunobiológico. Escolha um imunobiológico no filtro acima e consulte novamente para ver a cobertura por município.
      </div>}
      {vaccineCode && <div className="history-table-card">
        <div className="card-heading"><div><h3>Percentual oficial de cobertura</h3><p>Imunobiológico: {result.coverageRecords[0]?.vaccineName || 'Código ' + vaccineCode}</p></div><span className="source-tag">{formatNumber(result.summary.indicatorRows)} linhas</span></div>
        <div className="data-table-wrap"><table className="data-table">
          <thead><tr><th>Município</th><th>Doses</th><th>População-alvo</th><th>Cobertura</th></tr></thead>
          <tbody>{result.coverageRecords.map((item,index) => <tr key={item.municipalityCode + '-' + item.vaccineCode + '-' + index}><td>{municipalityName(item.municipalityCode, municipalities)}</td><td>{formatNumber(item.doses)}</td><td>{formatNumber(item.targetPopulation)}</td><td>{item.coveragePercent == null ? '—' : item.coveragePercent.toLocaleString('pt-BR',{maximumFractionDigits:2}) + '%'}</td></tr>)}</tbody>
        </table></div>
        {result.summary.truncated && <p className="history-empty">Exibindo as primeiras 500 linhas. Selecione um município para restringir a consulta.</p>}
      </div>}
    </>}

    {result && <div className="source-note"><Database size={14}/><span>Origem oficial declarada: {result.source.originalFile || result.source.originalSource || 'DATASUS / SI-PNI'} · Arquivo Parquet redistribuído pelo <a href={result.source.mirrorRepository || 'https://github.com/SidneyBissoli/healthbr-data'} target="_blank" rel="noreferrer">healthbr-data</a> (CC-BY 4.0) · Processado em {String(result.source.processingTimestamp || '').slice(0,10)}. Os valores são da série histórica DPNI/CPNI, não dos microdados de 2020+.</span></div>}
    <div className="history-footnote">As doses são quantidades registradas, não número de pessoas vacinadas. Os percentuais de cobertura são exibidos por imunobiológico e município; não são somados entre vacinas. Os códigos municipais antigos foram normalizados para os seis primeiros dígitos IBGE.</div>
  </section>
}
