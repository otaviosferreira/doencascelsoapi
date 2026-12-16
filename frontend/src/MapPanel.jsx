import { useEffect, useMemo, useState } from 'react'
import { geoMercator, geoPath } from 'd3-geo'
import { MapPin, RotateCcw } from 'lucide-react'

const stateNames = {
  AC:'Acre', AL:'Alagoas', AP:'Amapá', AM:'Amazonas', BA:'Bahia', CE:'Ceará',
  DF:'Distrito Federal', ES:'Espírito Santo', GO:'Goiás', MA:'Maranhão', MT:'Mato Grosso',
  MS:'Mato Grosso do Sul', MG:'Minas Gerais', PA:'Pará', PB:'Paraíba', PR:'Paraná',
  PE:'Pernambuco', PI:'Piauí', RJ:'Rio de Janeiro', RN:'Rio Grande do Norte',
  RS:'Rio Grande do Sul', RO:'Rondônia', RR:'Roraima', SC:'Santa Catarina',
  SE:'Sergipe', SP:'São Paulo', TO:'Tocantins'
}
const ibgeToUf = {
  '11':'RO','12':'AC','13':'AM','14':'RR','15':'PA','16':'AP','17':'TO',
  '21':'MA','22':'PI','23':'CE','24':'RN','25':'PB','26':'PE','27':'AL','28':'SE','29':'BA',
  '31':'MG','32':'ES','33':'RJ','35':'SP','41':'PR','42':'SC','43':'RS',
  '50':'MS','51':'MT','52':'GO','53':'DF'
}

export default function MapPanel({ api, selectedState, onSelectState, selectedMunicipality, onSelectMunicipality }) {
  const [municipalityView, setMunicipalityView] = useState(false)
  const [geo, setGeo] = useState(null)
  const [municipalities, setMunicipalities] = useState({})
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    const query = municipalityView && selectedState ? '?state=' + selectedState : ''
    fetch(api + '/territories/map' + query)
      .then(async response => {
        const body = await response.json()
        if (!response.ok) throw new Error(body.message || 'Falha ao carregar o mapa.')
        return body
      })
      .then(body => { if (active) setGeo(body.data) })
      .catch(err => { if (active) { setGeo(null); setError(err.message) } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [api, municipalityView, selectedState])

  useEffect(() => {
    if (!municipalityView || !selectedState) return
    let active = true
    fetch(api + '/territories/municipalities?state=' + selectedState)
      .then(response => response.json())
      .then(body => {
        if (active) setMunicipalities(Object.fromEntries((body.data || []).map(item => [String(item.id), item.name])))
      })
      .catch(() => { if (active) setMunicipalities({}) })
    return () => { active = false }
  }, [api, municipalityView, selectedState])

  const pathFor = useMemo(() => {
    if (!geo?.features?.length) return null
    const projection = geoMercator().fitSize([760, 430], geo)
    return geoPath(projection)
  }, [geo])

  function chooseFeature(feature) {
    const code = String(feature.properties?.codarea || feature.id || '')
    if (municipalityView) {
      const name = municipalities[code]
      if (name) onSelectMunicipality(code)
      return
    }
    const uf = ibgeToUf[code.slice(-2)] || ibgeToUf[code]
    if (uf) {
      onSelectState(uf)
      onSelectMunicipality('')
      setMunicipalityView(true)
    }
  }

  return <section className="content-card map-card">
    <div className="card-heading map-heading">
      <div><span className="eyebrow">MAPA INTERATIVO · IBGE</span><h2>{municipalityView ? 'Municípios de ' + (stateNames[selectedState] || selectedState) : 'Explore o Brasil por estado'}</h2><p>{municipalityView ? 'Clique em um município para filtrar os indicadores.' : 'Clique em um estado para abrir seus municípios.'}</p></div>
      {municipalityView && <button className="map-back" onClick={() => { setMunicipalityView(false); onSelectMunicipality('') }}><RotateCcw size={14}/> Voltar aos estados</button>}
    </div>
    {loading ? <div className="map-message">Carregando malha territorial oficial do IBGE…</div> : error ? <div className="map-message map-error">{error}</div> : geo && pathFor ? <div className="map-canvas"><svg viewBox="0 0 760 430" role="img" aria-label={municipalityView ? 'Mapa de municípios' : 'Mapa dos estados do Brasil'}>
      {geo.features.map((feature, index) => {
        const code = String(feature.properties?.codarea || feature.id || '')
        const name = municipalityView ? (municipalities[code] || 'Município ' + code) : (stateNames[ibgeToUf[code.slice(-2)] || ibgeToUf[code]] || 'Estado')
        const active = municipalityView ? selectedMunicipality === code : selectedState === (ibgeToUf[code.slice(-2)] || ibgeToUf[code])
        return <path key={code || index} d={pathFor(feature) || ''} className={active ? 'map-shape selected' : 'map-shape'} onClick={() => chooseFeature(feature)} role="button" tabIndex={0} aria-label={name} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') chooseFeature(feature) }}>
          <title>{name}</title>
        </path>
      })}
    </svg></div> : <div className="map-message">A malha territorial ainda não está disponível.</div>}
    <div className="map-footnote"><span><MapPin size={13}/> Fonte: malhas territoriais do IBGE</span><button onClick={() => { setMunicipalityView(false); onSelectMunicipality('') }}>Ver todos os estados</button></div>
  </section>
}
