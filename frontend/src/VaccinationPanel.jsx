import { useState } from 'react'
import { Syringe, Search, Database, Info, MapPin } from 'lucide-react'

const years = Array.from({ length: 26 }, (_, index) => String(2019 - index))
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
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function consult() {
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const params = new URLSearchParams({ dataset, year, state })
      if (municipality) params.set('municipality', municipality)
      if (vaccineCode) params.set('vaccineCode', vaccineCode)
      if (dataset === 'doses' && doseCode) params.set('doseCode', doseCode)
      if (dataset === 'doses' && ageGroup) params.set('ageGroup', ageGroup)
      if (dataset === 'coverage' && ageGroup) params.set('ageGroup', ageGroup)
      if (dataset === 'coverage' && doseCode) params.set('doseCode', doseCode)
      const response = await fetch(api + '/vaccination/historical?' + params)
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
        <span className="eyebrow">PROGRAMA NACIONAL DE IMUNIZAÇÕES · SÉRIE HISTÓRICA</span>
        <h2>Vacinação por município</h2>
        <p>Consulte doses aplicadas e indicadores de cobertura do SI-PNI entre 1994 e 2019.</p>
      </div>
      <span className="source-tag">DATASUS · SI-PNI</span>
    </div>

    <div className="history-notice">
      <Info size={17}/>
      <span>Esta consulta usa os arquivos históricos agregados DPNI/CPNI. A série agregada termina em 2019. Os microdados a partir de 2020 estão em avaliação separada e não são somados aqui.</span>
    </div>

    <div className="vaccination-controls">
      <label>Indicador
        <select value={dataset} onChange={event => { setDataset(event.target.value); setVaccineCode(''); setDoseCode(''); setAgeGroup(''); setResult(null) }}>
          <option value="doses">Doses aplicadas</option>
          <option value="coverage">Cobertura vacinal</option>
        </select>
      </label>
      <label>Ano
        <select value={year} onChange={event => { setYear(event.target.value); setResult(null); setVaccineCode('') }}>
          {years.map(item => <option key={item} value={item}>{item}</option>)}
        </select>
      </label>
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
      <label>Faixa etária
        <select value={ageGroup} onChange={event => setAgeGroup(event.target.value)}>
          <option value="">Todas</option>
          {(result?.ageGroups || []).map(item => <option key={item.code} value={item.code}>{item.name} · {item.code}</option>)}
        </select>
      </label>
      <button className="primary-button" onClick={consult} disabled={loading}>
        <Search size={16}/>{loading ? 'Consultando...' : 'Consultar vacinação'}
      </button>
    </div>

    <div className="selection-line"><MapPin size={14}/><span>{selectedPlace}</span><span className="separator">•</span><span>{year}</span><span className="separator">•</span><span>{dataset === 'doses' ? 'Doses aplicadas' : 'Cobertura vacinal'}</span></div>

    {error && <div className="compare-message">{error}</div>}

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

    {result && <div className="source-note"><Database size={14}/><span>Origem oficial declarada: {result.source.originalFile || 'DATASUS / SI-PNI'} · Arquivo Parquet redistribuído pelo <a href={result.source.mirrorRepository || 'https://github.com/SidneyBissoli/healthbr-data'} target="_blank" rel="noreferrer">healthbr-data</a> (CC-BY 4.0) · Processado em {String(result.source.processingTimestamp || '').slice(0,10)}. Os valores são da série histórica DPNI/CPNI, não dos microdados de 2020+.</span></div>}
    <div className="history-footnote">As doses são quantidades registradas, não número de pessoas vacinadas. Os percentuais de cobertura são exibidos por imunobiológico e município; não são somados entre vacinas. Os códigos municipais antigos foram normalizados para os seis primeiros dígitos IBGE.</div>
  </section>
}
