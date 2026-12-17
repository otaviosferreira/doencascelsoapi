import { useEffect, useMemo, useState } from 'react'
import { Activity, ArrowDownUp, BarChart3, ChevronDown, MapPin, Search, ShieldCheck, Syringe } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import MapPanel from './MapPanel'
import VaccinationPanel from './VaccinationPanel'

const API = import.meta.env.VITE_API_URL || 'http://localhost:3333/api'
const states = [
  ['AC','Acre'],['AL','Alagoas'],['AP','Amapá'],['AM','Amazonas'],['BA','Bahia'],['CE','Ceará'],['DF','Distrito Federal'],['ES','Espírito Santo'],['GO','Goiás'],['MA','Maranhão'],['MT','Mato Grosso'],['MS','Mato Grosso do Sul'],['MG','Minas Gerais'],['PA','Pará'],['PB','Paraíba'],['PR','Paraná'],['PE','Pernambuco'],['PI','Piauí'],['RJ','Rio de Janeiro'],['RN','Rio Grande do Norte'],['RS','Rio Grande do Sul'],['RO','Rondônia'],['RR','Roraima'],['SC','Santa Catarina'],['SP','São Paulo'],['SE','Sergipe'],['TO','Tocantins']
]
const diseases = ['Todas as doenças','Dengue','Chikungunya','Zika','Febre amarela','COVID-19','Tuberculose','Hanseníase','Malária','Influenza']
const years = Array.from({ length: 17 }, (_, index) => String(2026 - index))

function Metric({ label, value, detail, icon: Icon }) {
  return <article className="metric"><div className="metric-top"><span>{label}</span><Icon size={18}/></div><strong>{value}</strong><small>{detail}</small></article>
}

export default function App() {
  const [state, setState] = useState('BA')
  const [municipality, setMunicipality] = useState('')
  const [disease, setDisease] = useState('Todas as doenças')
  const [year, setYear] = useState('2026')
  const [municipalities, setMunicipalities] = useState([])
  const [summary, setSummary] = useState(null)
  const [comparison, setComparison] = useState({ a: 'BA', b: 'SP' })
  const [comparisonType, setComparisonType] = useState('state')
  const [comparisonMunicipalities, setComparisonMunicipalities] = useState({ a: '', b: '' })
  const [compareData, setCompareData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('Aguardando conexão com a fonte oficial de dados.')
  const [tab, setTab] = useState('visao-geral')

  useEffect(() => {
    fetch(API + '/health').then(r => r.json()).then(() => setMessage('API do projeto conectada.')).catch(() => setMessage('API do projeto ainda não está disponível. Inicie o backend para carregar dados oficiais.'))
  }, [])

  useEffect(() => {
    fetch(API + '/territories/municipalities?state=' + state)
      .then(r => r.json()).then(d => setMunicipalities(d.data || []))
      .catch(() => setMunicipalities([]))
  }, [state])

  useEffect(() => {
    if (municipalities.length < 2) return
    setComparisonMunicipalities(current => ({
      a: municipalities.some(item => item.id === current.a) ? current.a : municipalities[0].id,
      b: municipalities.some(item => item.id === current.b) ? current.b : municipalities[1].id
    }))
  }, [municipalities])

  async function loadData() {
    setLoading(true)
    setSummary(null)
    try {
      const params = new URLSearchParams({ state, disease, year })
      if (municipality) params.set('municipality', municipality)
      const response = await fetch(API + '/indicators?' + params)
      const result = await response.json()
      setSummary(result)
      setMessage(result.message || (response.ok ? 'Consulta concluída.' : 'A consulta não foi concluída.'))
    } catch {
      setMessage('Não foi possível consultar o backend. Verifique se a API está publicada e configurada.')
    } finally { setLoading(false) }
  }

  async function compare() {
    try {
      const params = new URLSearchParams({ type: comparisonType, a: comparisonType === 'state' ? comparison.a : comparisonMunicipalities.a, b: comparisonType === 'state' ? comparison.b : comparisonMunicipalities.b, disease, year })
      const response = await fetch(API + '/compare?' + params)
      setCompareData(await response.json())
    } catch { setCompareData({ status: 'unavailable', message: 'Não foi possível consultar a comparação.' }) }
  }

  const stateName = useMemo(() => states.find(s => s[0] === state)?.[1] || state, [state])
  const chartData = summary?.series || []

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Activity size={22}/></div><div><b>Saúde<span> em Dados</span></b><small>BRASIL · PAINEL PÚBLICO</small></div></div>
      <div className="side-label">PAINEL</div>
      <button className={tab === 'visao-geral' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('visao-geral')}><BarChart3 size={18}/> Visão geral</button>
      <button className={tab === 'comparar' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('comparar')}><ArrowDownUp size={18}/> Comparar regiões</button>
      <button className={tab === 'vacinacao' ? 'nav-item active' : 'nav-item'} onClick={() => setTab('vacinacao')}><Syringe size={18}/> Vacinação histórica</button>
      <div className="side-note"><ShieldCheck size={17}/><p>Dados públicos para apoiar a compreensão dos indicadores de saúde no Brasil.</p></div>
      <div className="sidebar-footer">Fontes oficiais · Ministério da Saúde</div>
    </aside>
    <main className="main">
      <header className="topbar"><div><span className="eyebrow">MONITORAMENTO EPIDEMIOLÓGICO</span><h1>Saúde em Dados</h1><p>Explore indicadores de doenças e vacinação por território.</p></div><div className="live-pill"><span/> Painel de consulta</div></header>
      <section className="filter-panel">
        <div className="section-heading"><div><span className="eyebrow">{tab === 'vacinacao' ? 'TERRITÓRIO DA VACINAÇÃO' : 'CONSULTA TERRITORIAL'}</span><h2>{tab === 'vacinacao' ? 'Escolha o recorte territorial' : 'Encontre os indicadores'}</h2></div><span className="filter-hint"><Search size={15}/> Filtre os dados abaixo</span></div>
        <div className="filters">
          <label>Estado<select value={state} onChange={e => {setState(e.target.value);setMunicipality('')}}>{states.map(s => <option value={s[0]} key={s[0]}>{s[1]} ({s[0]})</option>)}</select></label>
          <label>Município<select value={municipality} onChange={e => setMunicipality(e.target.value)}><option value="">Todos os municípios</option>{municipalities.map(m => <option key={m.id || m.name} value={m.id}>{m.name}</option>)}</select></label>
          {tab !== 'vacinacao' && <>
            <label>Doença<select value={disease} onChange={e => setDisease(e.target.value)}>{diseases.map(d => <option key={d}>{d}</option>)}</select></label>
            <label>Período<select value={year} onChange={e => setYear(e.target.value)}>{years.map(y => <option key={y}>{y}</option>)}</select></label>
            <button className="primary-button" onClick={loadData} disabled={loading}><Search size={17}/>{loading ? 'Consultando...' : 'Consultar dados'}</button>
          </>}
        </div>
        <div className="selection-line"><MapPin size={14}/><span>Exibindo recorte de <b>{municipalities.find(m => m.id === municipality)?.name || stateName}</b>, {stateName}</span>{tab !== 'vacinacao' && <><span className="separator">•</span><span>{disease}</span><span className="separator">•</span><span>{year}</span></>}</div>
      </section>

      {tab === 'visao-geral' && <MapPanel api={API} selectedState={state} onSelectState={setState} selectedMunicipality={municipality} onSelectMunicipality={setMunicipality}/>}

      {tab === 'visao-geral' ? <>
        {summary?.status === 'mapping_pending' && <section className="mapping-notice"><b>Integração em andamento — indicadores ainda não disponíveis</b><p>{summary.message}</p><small>Atualmente, os indicadores epidemiológicos integrados são Dengue, Chikungunya e Zika. A vacinação está disponível na aba “Vacinação histórica” para 2010–2026, com séries agregadas até 2019 e registros individuais agregados a partir de 2020.</small></section>}
        <div className="metrics-grid">
          <Metric label="Casos prováveis" value={summary?.totals?.cases ?? '—'} detail="Notificações não descartadas no SINAN" icon={Activity}/>
          <Metric label="Óbitos pelo agravo" value={summary?.totals?.deaths ?? '—'} detail={summary?.totals?.deathsUnderInvestigation != null ? `${summary.totals.deathsUnderInvestigation} em investigação` : "Conforme evolução no SINAN"} icon={Activity}/>
          <Metric label="Doses aplicadas" value={summary?.totals?.vaccinations ?? '—'} detail="Série de vacinação 2010–2026 na aba Vacinação" icon={Syringe}/>
          <Metric label="Municípios com registros" value={summary?.totals?.municipalities ?? '—'} detail="Com notificações no recorte" icon={MapPin}/>
        </div>
        <section className="content-card vaccination-notice">
          <div>
            <span className="eyebrow">PROGRAMA NACIONAL DE IMUNIZAÇÕES</span>
            <h2>Vacinação histórica disponível</h2>
            <p>O painel consulta doses aplicadas e cobertura vacinal do SI-PNI entre 2010 e 2019, além dos registros de doses de 2020 a 2026. Use os filtros por estado, município, ano, imunobiológico e tipo de dose. As duas séries têm bases territoriais e metodologias diferentes e não devem ser somadas diretamente.</p>
            <div className="vaccination-links">
              <a href="https://sipni.datasus.gov.br/si-pni-web/faces/relatorio/consolidado/dosesAplicadasMensal.jsf" target="_blank" rel="noreferrer">SI-PNI: doses aplicadas por mês e município ↗</a>
              <a href="https://infoms.saude.gov.br/extensions/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_MENU_COBERTURA/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_MENU_COBERTURA.html" target="_blank" rel="noreferrer">Painel oficial de cobertura vacinal ↗</a>
              <a href="https://datasus.saude.gov.br/informacoes-de-saude-tabnet/" target="_blank" rel="noreferrer">DATASUS Tabnet: cobertura vacinal ↗</a>
            </div>
          </div>
        </section>
        <section className="content-card chart-card"><div className="card-heading"><div><span className="eyebrow">SÉRIE HISTÓRICA</span><h2>Casos por período</h2></div><span className="source-tag">{summary?.status === 'ok' ? 'SINAN · atualizado em 28/11/2026' : 'Aguardando consulta'}</span></div>
          {chartData.length ? <div className="chart"><ResponsiveContainer width="100%" height="100%"><BarChart data={chartData}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#26364a"/><XAxis dataKey="period" stroke="#8fa1b8"/><YAxis stroke="#8fa1b8"/><Tooltip contentStyle={{background:'#101d2d',border:'1px solid #293b51',borderRadius:10}}/><Bar dataKey="cases" fill="#27b6a5" radius={[5,5,0,0]}/></BarChart></ResponsiveContainer></div> : <div className="empty-chart"><div className="empty-icon"><BarChart3 size={25}/></div><b>Nenhuma série carregada</b><p>Selecione os filtros e clique em “Consultar dados”. Selecione os filtros e clique em “Consultar dados” para carregar a série mensal oficial.</p></div>}
        </section>
      </> : tab === 'comparar' ? <section className="content-card compare-card">
        <div className="card-heading"><div><span className="eyebrow">ANÁLISE COMPARATIVA</span><h2>Compare territórios</h2><p>Compare os indicadores do mesmo agravo e período em dois territórios.</p></div></div>
        <div className="compare-type-switch">
          <button className={comparisonType === 'state' ? 'selected' : ''} onClick={() => {setComparisonType('state');setCompareData(null)}}>Estados</button>
          <button className={comparisonType === 'municipality' ? 'selected' : ''} onClick={() => {setComparisonType('municipality');setCompareData(null)}}>Municípios</button>
        </div>
        {comparisonType === 'state' ? <div className="compare-controls">
          <label>Primeiro estado<select value={comparison.a} onChange={e=>setComparison({...comparison,a:e.target.value})}>{states.map(s=><option value={s[0]} key={s[0]}>{s[1]}</option>)}</select></label>
          <div className="versus">VS</div>
          <label>Segundo estado<select value={comparison.b} onChange={e=>setComparison({...comparison,b:e.target.value})}>{states.map(s=><option value={s[0]} key={s[0]}>{s[1]}</option>)}</select></label>
          <button className="primary-button" onClick={compare}>Comparar</button>
        </div> : <div>
          <p className="compare-scope">Municípios do estado selecionado no filtro principal: <b>{stateName}</b>.</p>
          <div className="compare-controls">
            <label>Primeiro município<select value={comparisonMunicipalities.a} onChange={e=>setComparisonMunicipalities({...comparisonMunicipalities,a:e.target.value})}>{municipalities.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}</select></label>
            <div className="versus">VS</div>
            <label>Segundo município<select value={comparisonMunicipalities.b} onChange={e=>setComparisonMunicipalities({...comparisonMunicipalities,b:e.target.value})}>{municipalities.map(m=><option value={m.id} key={m.id}>{m.name}</option>)}</select></label>
            <button className="primary-button" onClick={compare} disabled={!comparisonMunicipalities.a || !comparisonMunicipalities.b}>Comparar</button>
          </div>
        </div>}
        {compareData?.status === 'ok' && <div className="compare-results">
          {compareData.data.map((item,index) => {
            const label = compareData.type === 'state' ? states.find(s=>s[0]===item.territory)?.[1] || item.territory : municipalities.find(m=>m.id===item.territory)?.name || item.territory
            return <article className="compare-result" key={item.territory}>
              <span>{label}</span>
              <strong>{item.totals.cases.toLocaleString('pt-BR')}</strong>
              <small>casos prováveis</small>
              <div><b>{item.totals.deaths.toLocaleString('pt-BR')}</b> óbitos pelo agravo</div>
              <div><b>{item.totals.deathsUnderInvestigation.toLocaleString('pt-BR')}</b> em investigação</div>
            </article>
          })}
          <p className="compare-difference">Diferença de casos: <b>{Math.abs(compareData.data[0].totals.cases - compareData.data[1].totals.cases).toLocaleString('pt-BR')}</b></p>
        </div>}
        {compareData && compareData.status !== 'ok' && <div className="compare-message">{compareData.message || 'Não foi possível concluir a comparação.'}</div>}
      </section> : <VaccinationPanel api={API} state={state} municipality={municipality} municipalities={municipalities}/>}
      <footer className="status-footer"><span className="status-dot"/>{message}<span className="footer-right">Saúde em Dados · Brasil</span></footer>
    </main>
  </div>
}