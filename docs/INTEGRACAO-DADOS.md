# Integração de dados oficiais

## Fontes

- Ministério da Saúde — API de Dados Abertos: https://apidadosabertos.saude.gov.br/v1/
- Arquivos SINAN Parquet do Portal de Dados Abertos do SUS, no armazenamento S3.
- IBGE — API de localidades: https://servicodados.ibge.gov.br/api/v1/localidades/
- IBGE — malhas territoriais GeoJSON: https://servicodados.ibge.gov.br/api/v3/malhas/

A API DEMAS/Swagger foi catalogada, mas a conexão HTTP ao host da API recusou conexões nos ambientes testados. Para não bloquear os indicadores, o backend usa os arquivos oficiais Parquet publicados no S3.

## Recursos SINAN integrados

- Dengue: \`SINAN/Dengue/parquet/DENGBR{ano}.parquet.zip\`
- Chikungunya: \`SINAN/Chikungunya/parquet/CHIKBR{ano}.parquet.zip\`
- Zika: \`SINAN/Zikavirus/parquet/ZIKA{ano}.parquet.zip\`

**Cobertura validada:** anos de 2025 e 2026. Os arquivos maiores são processados em lotes de 25 mil linhas para respeitar a memória do Render Free. A série temporal usa o ano dos primeiros sintomas e exclui registros fora do ano selecionado.

## Metodologia

- **Território:** usa UF e município de residência do paciente (\`SG_UF\` e \`ID_MN_RESI\`), não o município da unidade notificadora.
- **Casos prováveis:** considera notificações não descartadas. Como a ficha Dengue/Chikungunya é unificada, dengue considera \`CLASSI_FIN\` 10, 11 e 12; chikungunya considera \`CLASSI_FIN\` 13; descartados são excluídos (\`CLASSI_FIN=5\`). Para zika, descartados são excluídos (\`CLASSI_FIN=2\`).
- **Duplicidades:** registros marcados como duplicidade não são contados (\`NDUPLIC_N=2\`).
- **Óbitos:** \`EVOLUCAO=2\` é contado como óbito pelo agravo; \`EVOLUCAO=4\` é informado separadamente como óbito em investigação.
- **Série temporal:** usa a data dos primeiros sintomas (\`DT_SIN_PRI\`), com fallback para a data de notificação (\`DT_NOTIFIC\`).
- **Atualização da fonte:** recursos consultados com data de atualização informada de 28/11/2026. O backend informa essa data na resposta.

## Endpoints do backend

- \`GET /api/health\` — status e fontes configuradas.
- \`GET /api/territories/states\` — 27 UFs.
- \`GET /api/territories/municipalities?state=BA\` — municípios e códigos IBGE.
- \`GET /api/territories/map\` — malha nacional GeoJSON por UF.
- \`GET /api/territories/map?state=BA\` — malha municipal GeoJSON da UF.
- \`GET /api/indicators?state=BA&disease=Dengue&year=2026\` — indicadores por estado.
- \`GET /api/indicators?state=BA&municipality=2927408&disease=Dengue&year=2026\` — indicadores por município.
- \`GET /api/compare?type=state&a=BA&b=SP&disease=Dengue&year=2026\` — comparação entre estados.
- \`GET /api/compare?type=municipality&a=2927408&b=2304400&disease=Dengue&year=2026\` — comparação entre municípios.
- \`GET /api/sources/sinan/inspect/dengue?year=2026\` — inspeção técnica de schema e amostra do arquivo.
- \`GET /api/sources/connectivity\` — diagnóstico de conectividade das fontes.

## Limitações atuais

- Indicadores reais integrados: dengue, chikungunya e zika (2025 e 2026).
- Febre amarela, COVID-19, tuberculose, hanseníase, malária, influenza e outros agravos ainda não possuem agregação implementada.
- **PNI recente (2020+):** a API DEMAS e os formulários SI-PNI continuam instáveis/indisponíveis a partir do Render. Os arquivos mensais do Ministério são grandes demais para processamento dentro do Render Free. Os microdados 2020+ ainda não são incorporados ao painel; por isso `vaccinations` permanece `null` nas respostas epidemiológicas `/api/indicators`. A série histórica agregada 1994–2019 passou a ser consultável separadamente por `/api/vaccination/historical`.
- Os óbitos em investigação são exibidos separadamente e não somados aos óbitos pelo agravo.
- Os arquivos SINAN podem ser preliminares e sofrer revisões; os resultados devem ser interpretados conforme a data de atualização da fonte.

## Vacinação PNI

- Catálogo oficial: https://dadosabertos.saude.gov.br/dataset/doses-aplicadas-pelo-programa-de-nacional-de-imunizacoes-pni-2026
- Arquivos mensais CSV seguem o padrão `https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/PNI/csv/vacinacao_{mes}_{ano}_csv.zip`.
- Painel oficial de cobertura vacinal: https://infoms.saude.gov.br/extensions/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_MENU_COBERTURA/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_MENU_COBERTURA.html
- DATASUS — Imunizações desde 1994: https://datasus.saude.gov.br/acesso-a-informacao/imunizacoes-desde-1994/.
- O painel mantém o indicador de doses sem valor na consulta epidemiológica 2025–2026; a série histórica PNI 1994–2019 fica disponível na aba **Vacinação histórica** e não é misturada aos indicadores SINAN.

## Deploy

- Frontend Vercel: raiz \`frontend\`, variável \`VITE_API_URL=/api\`; \`frontend/vercel.json\` encaminha as rotas API para o Render.
- Backend Render: raiz \`backend\`, \`npm install\`, \`npm start\`, health check \`/api/health\`.


### Fontes agregadas oficiais de vacinação — verificação complementar

O Ministério da Saúde confirma que os relatórios públicos do Tabnet apresentam doses aplicadas e coberturas vacinais agregadas por município, UF, região e Brasil. O SI-PNI também publica o relatório **Consolidado de Doses Aplicadas**, com filtros de UF, município, ano, estratégia, produto e dose e visualização mensal.

- SI-PNI — doses aplicadas por mês: https://sipni.datasus.gov.br/si-pni-web/faces/relatorio/consolidado/dosesAplicadasMensal.jsf
- SI-PNI — cobertura vacinal de influenza: https://sipni.datasus.gov.br/si-pni-web/faces/relatorio/consolidado/coberturaVacinalCampanhaInfluenza.jsf
- Ministério da Saúde — orientação sobre relatórios agregados: https://www.gov.br/saude/pt-br/acesso-a-informacao/sic/dados-em-transparencia-ativa/svsa/vacinacao/vacinacao
- DATASUS Tabnet: https://datasus.saude.gov.br/informacoes-de-saude-tabnet/

**Status técnico:** as páginas oficiais são identificadas e a rota `GET /api/sources/pni/official-reports` verifica sua disponibilidade HTTP. A extração automatizada ainda não foi ativada: os formulários SI-PNI usam fluxo JSF e a consulta Tabnet precisa de parâmetros de tabulação confirmados. A resposta informa explicitamente `automatedIntegration: false` para não confundir a disponibilidade do relatório com dados já importados no Saúde em Dados. O indicador `vaccinations` permanece `null` até a validação do retorno e da metodologia.


### Retomada dos testes de produção — 16/12/2026

Rotas testadas no domínio publicado:

- `GET /api/health`: HTTP 200.
- `GET /api/territories/states`: HTTP 200; lista de UFs.
- `GET /api/territories/municipalities?state=BA`: HTTP 200; municípios da Bahia.
- `GET /api/territories/map?state=BA`: HTTP 200; geometria territorial.
- `GET /api/indicators?state=BA&disease=Dengue&year=2025`: HTTP 200; 64.980 casos e 46 óbitos, com 26 óbitos em investigação.
- `GET /api/indicators?state=BA&municipality=2927408&disease=Dengue&year=2025`: HTTP 200; 7.097 casos e 6 óbitos para o município consultado.
- `GET /api/indicators?state=BA&disease=Chikungunya&year=2025`: HTTP 200.
- `GET /api/indicators?state=BA&disease=Zika&year=2025`: HTTP 200.
- `GET /api/compare?type=state&a=BA&b=SP&disease=Dengue&year=2025`: HTTP 200; comparação retornada para BA e SP.
- `GET /api/sources/pni/resources?year=2026`: HTTP 200; 12/12 arquivos mensais PNI disponíveis. Os arquivos têm tamanhos da ordem de centenas de MB a vários GB.
- `GET /api/sources/pni/official-reports`: HTTP 200; Tabnet e relatório de cobertura de influenza acessíveis no teste; relatório de doses mensais apresentou timeout.
- `GET /api/sources/pni/sipni-form`: rota diagnóstica responde, mas a conexão de saída do Render para o SI-PNI expirou por timeout.

Observação: as rotas territoriais corretas usam o prefixo `/api/territories/*`; `/api/states` e `/api/municipalities` não existem e retornam 404. Os testes de indicadores e território passaram nas rotas corretas.

### Conclusão técnica sobre vacinação

A página de transparência ativa do Ministério da Saúde confirma que o Tabnet publica indicadores agregados e anonimizados por município, UF, região e Brasil, e que o OpenDataSUS também disponibiliza registros individuais anonimizados em CSV/API. Fonte: https://www.gov.br/saude/pt-br/acesso-a-informacao/sic/dados-em-transparencia-ativa/svsa/vacinacao/vacinacao

O formulário SI-PNI de doses aplicadas apresenta filtros por UF, município, ano, estratégia, produto e dose, com totalização mensal. A página foi indexada publicamente, mas o Render não conseguiu estabelecer conexão estável durante os testes. Fonte: https://sipni.datasus.gov.br/si-pni-web/faces/relatorio/consolidado/dosesAplicadasMensal.jsf

O DATASUS alerta que os dados de cobertura e doses aplicadas estão em fase de revisão. Por isso, não se deve tratar a consulta como uma série definitiva sem indicar a data de extração e as ressalvas metodológicas. Fonte: https://datasus.saude.gov.br/acesso-a-informacao/imunizacoes-desde-1994/

**Decisão:** não implementar scraping não confiável nem somar arquivos gigantes em memória no Render Free. Manter vacinação como `null` no painel, disponibilizar os relatórios oficiais e priorizar uma ingestão controlada (arquivo agregado exportado pelo SI-PNI/Tabnet ou pipeline externo com armazenamento e processamento adequados), com validação de município, imunobiológico, dose, período e data de carga antes de liberar os indicadores.


### Rodada ampliada de testes — 16/12/2026

**Testes positivos em produção:**

- Mapa nacional: HTTP 200, 27 UFs.
- Mapa da Bahia: HTTP 200, 417 municípios.
- Lista de municípios da Bahia: HTTP 200, 417 registros.
- Dengue BA 2025: HTTP 200, 64.980 casos, 46 óbitos, 26 em investigação, 12 competências mensais.
- Dengue Salvador (código IBGE 2927408) 2025: HTTP 200, 7.097 casos, 6 óbitos.
- Chikungunya BA 2025: HTTP 200, 2.540 casos e 2 óbitos.
- Zika BA 2025: HTTP 200, 353 casos e 1 óbito.
- Todas as doenças integradas BA 2025: HTTP 200, 67.873 casos, 49 óbitos e 32 em investigação.
- Dengue BA 2026: HTTP 200, 56.441 casos, 52 óbitos e 18 em investigação.
- Chikungunya BA 2026: HTTP 200, 13.962 casos e 6 óbitos.
- Zika BA 2026: HTTP 200, 285 casos; a fonte retornou 11 competências com registros.
- Todas as doenças integradas BA 2026: HTTP 200, 70.688 casos, 58 óbitos e 20 em investigação.
- Comparação de estados BA × SP para dengue em 2025 e 2026: HTTP 200.
- Comparação de municípios Salvador × Feira de Santana para dengue em 2025: HTTP 200.
- Comparação municipal para Zika em 2026: HTTP 200.
- Catálogo de fontes, lista de recursos PNI e relatórios públicos: rotas HTTP 200.
- Arquivos mensais PNI: 12/12 em 2025 e 12/12 em 2026 disponíveis no armazenamento oficial.

**Testes de validação/erro:**

- UF inválida: HTTP 400.
- Código municipal inválido: HTTP 400.
- Ano fora do período integrado: HTTP 400.
- Comparação de território com ele mesmo: HTTP 400.
- Tuberculose ainda sem mapeamento SINAN: HTTP 501 com mensagem de integração pendente (comportamento esperado).

**Dependências externas não aprovadas:**

- `GET /api/sources/vaccination/2025` e `/2026`: HTTP 502 `ECONNREFUSED` no host da API DEMAS.
- `GET /api/sources/pni/sipni-form`: HTTP 502 `UND_ERR_CONNECT_TIMEOUT` ao acessar o SI-PNI a partir do Render.
- Relatório de doses mensais do SI-PNI e relatório de cobertura de influenza podem expirar por timeout; a disponibilidade varia entre consultas.
- A aplicação não depende de Supabase: frontend e backend não possuem SDK, credenciais, consultas ou persistência vinculados a esse serviço. As consultas são feitas diretamente às fontes públicas, com cache temporário no backend.

**Automação:** GitHub Actions, workflow `CI — Saúde em Dados`, execução #61 para o commit de documentação concluída com sucesso. As etapas `Test backend` e `Build frontend` foram aprovadas.

**Deploys verificados:** Render backend no estado `live`; Vercel frontend no estado `READY` para o commit `59225b3`.

### Cobertura vacinal recente por residência (2023+)

O Ministério da Saúde publica o painel oficial **Cobertura Vacinal — Calendário Nacional por residência**, com dados da RNDS agrupados pelo local de residência do cidadão:

- Painel oficial: https://infoms.saude.gov.br/extensions/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_COBERTURA_RESIDENCIA/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_COBERTURA_RESIDENCIA.html
- A nota informativa do Ministério da Saúde descreve o numerador como doses aplicadas registradas na RNDS; para menores de 1 ano e 1 ano, o denominador utiliza SINASC do ano vigente; para pessoas com 2 anos ou mais, utiliza Censo 2022/IBGE. O painel tem atualização mensal e pode apresentar defasagem de aproximadamente dois meses.
- Os percentuais podem ultrapassar 100% devido a mobilidade entre municípios, inconsistências cadastrais ou diferenças nos denominadores.

**Endpoint de referência:** `GET /api/vaccination/residence/source`. Ele fornece a URL oficial, a base territorial e a metodologia conhecida, com `automatedIntegration: false`. A extração automatizada do painel ainda não foi validada; portanto, o sistema não reproduz nem estima percentuais recentes. A consulta de doses 2020+ continua identificada como município do estabelecimento de aplicação, e não deve ser confundida com residência.

### Possível espelho de dados PNI para futura ingestão

Foi identificado o projeto comunitário `SidneyBissoli/healthbr-data`, que publica SI-PNI em Parquet e documenta manifestos por partição com URL da fonte do Ministério, hash de origem, contagem de registros e hash dos Parquets. O projeto declara que os valores lógicos correspondem aos arquivos do Ministério e publica a redistribuição sob CC-BY 4.0.

- Repositório: https://github.com/SidneyBissoli/healthbr-data
- Documentação da política de proveniência: https://github.com/SidneyBissoli/healthbr-data/blob/master/docs/policy-reproducibility-pt.md
- Domínio de dados: https://data.sidneybissoli.com/

**Status:** candidato técnico de terceiros, não fonte primária nem integração aprovada. Antes de usar em produção, é necessário auditar o manifesto específico dos dados de vacinação, conferir a origem oficial, os hashes/contagens e a licença aplicável aos dados redistribuídos. Nenhuma chamada ou credencial desse serviço foi adicionada ao backend. As doses PNI seguem sem consolidação no painel.


## Integração histórica PNI (1994–2019) — publicada

A aba **Vacinação histórica** consulta partições estaduais DPNI (doses aplicadas) e CPNI (cobertura vacinal) em Parquet. A origem declarada em cada partição é o arquivo original do DATASUS FTP (DPNI{UF}{AA}.DBF ou CPNI{UF}{AA}.DBF). Como a conexão FTP/SI-PNI a partir do Render é instável, o projeto utiliza o espelho comunitário healthbr-data para leitura das partições. O espelho publica manifestos com URL da fonte, MD5 de origem, tamanho, timestamp de processamento e caminhos dos Parquets. O repositório documenta a licença CC-BY 4.0 e a política de reprodutibilidade. É uma redistribuição de terceiros, não uma API do Ministério da Saúde.

- Espelho/manifestos: https://data.sidneybissoli.com/sipni/agregados/
- Repositório e licença: https://github.com/SidneyBissoli/healthbr-data
- Política de proveniência: https://github.com/SidneyBissoli/healthbr-data/blob/master/docs/policy-reproducibility-pt.md
- Dicionários de códigos utilizados na interface: https://github.com/SidneyBissoli/healthbR/blob/main/R/sipni_dictionary_data.R

### Endpoint de consulta

GET /api/vaccination/historical?dataset=doses&year=2019&state=BA

Parâmetros:
- dataset=doses|coverage
- year=1994..2019
- state=UF
- municipality=2927408 (opcional; aceita 6 ou 7 dígitos)
- vaccineCode=074 (opcional)
- doseCode=01 e ageGroup=50 (opcionais quando o esquema daquele ano contém esses campos)

DPNI retorna quantidade de doses, agrupamentos por imunobiológico/tipo/faixa, série mensal quando disponível e até 100 municípios com maiores quantidades no recorte estadual. CPNI retorna opções de imunobiológicos e, quando um código é escolhido, percentuais oficiais linha a linha por município, com doses e população-alvo. Percentuais de cobertura nunca são somados ou promediados entre vacinas.

### Tratamento metodológico e limitações

- **Doses não são pessoas únicas.** QT_DOSE soma as doses registradas, incluindo doses repetidas, reforços e diferentes imunobiológicos.
- **Cobertura não é dose.** COBERT/COB é taxa percentual oficial de cada combinação município × indicador. Pode ultrapassar 100% nos dados publicados; valores originais são preservados e apresentados com essa ressalva.
- **Código municipal:** 1994–2012 usa sete dígitos; o dígito verificador é removido para cruzamento com a geografia IBGE de seis dígitos. 2013–2019 já usa seis dígitos.
- **Mudanças de esquema:** até 2012 existem campos FX_ETARIA e DOSE na cobertura; após 2013 a cobertura passa a indicadores compostos sem esses campos. Doses aplicadas também têm mudanças de colunas ao longo da série. Filtros que não existem naquele esquema não são apresentados.
- **Proveniência:** as respostas da API incluem o arquivo original, timestamp do processamento, partição e URL do Parquet; os manifestos históricos têm MD5 dos arquivos DBF de origem. Alguns manifestos antigos não têm SHA-256 por arquivo Parquet, então não afirmar hash do Parquet quando ausente.
- **Cobertura temporal publicada não garante todas as partições:** se determinado ano/UF não existir no manifesto, a API informa partição não encontrada; não preenche lacunas com zero.
- **Microdados 2020+:** continuam fora da integração funcional. O manifesto do espelho tem volume muito grande e as variáveis de residência/estabelecimento, dicionários e amostras precisam de validação separada antes de liberar contagens municipais atuais.

### Testes de produção PNI — 16/12/2026

Testes executados no domínio Vercel, encaminhados ao backend Render:

- /api/sources/pni/mirror-status: HTTP 200; os três manifestos históricos/microdados foram identificados; microdados 2020+ e agregados históricos têm origem/hash/contagens em seus manifestos.
- DPNI BA 1994: HTTP 200; 46.607 linhas na partição; esquema com município de 7 dígitos.
- DPNI BA 2018: HTTP 200; 635.997 linhas; partição maior testada sem timeout.
- DPNI BA 2019: HTTP 200; 174.600 linhas; 1.435.922 doses na resposta agregada e 417 municípios com registros.
- DPNI Salvador 2019: HTTP 200; 1.936 linhas selecionadas; 272.054 doses.
- DPNI Salvador 1994: HTTP 200; normalização de código de 7 dígitos para os 6 dígitos IBGE.
- CPNI BA 2019: HTTP 200; 9.563 linhas de origem e 417 municípios.
- CPNI poliomielite 2019: HTTP 200; 417 percentuais por município, com doses e população-alvo.
- CPNI BCG Salvador 1994 e 2013: HTTP 200; esquemas antigo com faixa/dose e novo com indicador composto, respectivamente.
- Parâmetros inválidos (dataset, ano, UF, município): HTTP 400.
- CI GitHub Actions #71: aprovado, com teste do backend e build do frontend.
- Deploy Render para o commit 16f57d3: publicado como LIVE; Vercel para o mesmo commit: READY.

**Importante:** os valores acima são resultados da partição histórica redistribuída, com origem registrada nos arquivos oficiais DATASUS. Não representam vacinação de 2020 em diante. A fonte pode sofrer revisões, e sua metodologia deve acompanhar os dados exibidos.
