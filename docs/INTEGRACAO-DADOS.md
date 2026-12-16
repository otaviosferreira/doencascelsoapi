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

**Cobertura operacional do painel:** ano de 2026. O arquivo de 2025 existe, mas a leitura integral ultrapassou a memória do plano Render Free e reiniciou a instância. Por segurança, o painel expõe apenas 2026 até que os arquivos maiores sejam pré-agregados fora do Render.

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

- Indicadores reais integrados: dengue, chikungunya e zika (2026).
- Febre amarela, COVID-19, tuberculose, hanseníase, malária, influenza e outros agravos ainda não possuem agregação implementada.
- Vacinação PNI ainda não está integrada ao painel.
- Os óbitos em investigação são exibidos separadamente e não somados aos óbitos pelo agravo.
- Os arquivos SINAN podem ser preliminares e sofrer revisões; os resultados devem ser interpretados conforme a data de atualização da fonte.

## Deploy

- Frontend Vercel: raiz \`frontend\`, variável \`VITE_API_URL=/api\`; \`frontend/vercel.json\` encaminha as rotas API para o Render.
- Backend Render: raiz \`backend\`, \`npm install\`, \`npm start\`, health check \`/api/health\`.
