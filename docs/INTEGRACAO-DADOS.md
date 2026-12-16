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
- **PNI:** a API DEMAS em `apidadosabertos.saude.gov.br` e o host legado `covid-insumos.saude.gov.br` recusaram conexão a partir do Render. Os arquivos mensais CSV do PNI no S3 estão publicados, mas os arquivos de 2025/2026 medidos nesta etapa variam aproximadamente de 0,7 GB a 4,9 GB comprimidos por mês. Não são processados no Render Free para evitar reinicializações por falta de memória; por isso `vaccinations` permanece `null` e não é exibido como zero.
- Os óbitos em investigação são exibidos separadamente e não somados aos óbitos pelo agravo.
- Os arquivos SINAN podem ser preliminares e sofrer revisões; os resultados devem ser interpretados conforme a data de atualização da fonte.

## Vacinação PNI

- Catálogo oficial: https://dadosabertos.saude.gov.br/dataset/doses-aplicadas-pelo-programa-de-nacional-de-imunizacoes-pni-2026
- Arquivos mensais CSV seguem o padrão `https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/PNI/csv/vacinacao_{mes}_{ano}_csv.zip`.
- Painel oficial de cobertura vacinal: https://infoms.saude.gov.br/extensions/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_MENU_COBERTURA/SEIDIGI_DEMAS_VACINACAO_CALENDARIO_NACIONAL_MENU_COBERTURA.html
- DATASUS — Imunizações desde 1994: https://datasus.saude.gov.br/acesso-a-informacao/imunizacoes-desde-1994/.
- O painel Saúde em Dados mantém o indicador de doses sem valor enquanto não houver uma fonte agregada que possa ser processada com segurança. Os links oficiais são apresentados na interface.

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
- O Supabase respondeu que o banco não estava acessível durante a tentativa de listar tabelas. Nenhuma alteração foi feita no banco.

**Automação:** GitHub Actions, workflow `CI — Saúde em Dados`, execução #61 para o commit de documentação concluída com sucesso. As etapas `Test backend` e `Build frontend` foram aprovadas.

**Deploys verificados:** Render backend no estado `live`; Vercel frontend no estado `READY` para o commit `59225b3`.

### Possível espelho de dados PNI para futura ingestão

Foi identificado o projeto comunitário `SidneyBissoli/healthbr-data`, que publica SI-PNI em Parquet e documenta manifestos por partição com URL da fonte do Ministério, hash de origem, contagem de registros e hash dos Parquets. O projeto declara que os valores lógicos correspondem aos arquivos do Ministério e publica a redistribuição sob CC-BY 4.0.

- Repositório: https://github.com/SidneyBissoli/healthbr-data
- Documentação da política de proveniência: https://github.com/SidneyBissoli/healthbr-data/blob/master/docs/policy-reproducibility-pt.md
- Domínio de dados: https://data.sidneybissoli.com/

**Status:** candidato técnico de terceiros, não fonte primária nem integração aprovada. Antes de usar em produção, é necessário auditar o manifesto específico dos dados de vacinação, conferir a origem oficial, os hashes/contagens e a licença aplicável aos dados redistribuídos. Nenhuma chamada ou credencial desse serviço foi adicionada ao backend. As doses PNI seguem sem consolidação no painel.
