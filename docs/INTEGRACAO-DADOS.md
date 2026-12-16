# Integração de dados oficiais

## Fontes e recursos identificados

- API DEMAS / Ministério da Saúde: https://covid-insumos.saude.gov.br/
- Swagger da API: https://covid-insumos.saude.gov.br/static/swagger.json
- IBGE — API de localidades: https://servicodados.ibge.gov.br/api/v1/localidades/

A documentação Swagger do DEMAS lista recursos para:
- Dengue: `/arboviroses/dengue`
- Chikungunya: `/arboviroses/chikungunya`
- Zika: `/arboviroses/zikavirus`
- Febre amarela: `/arboviroses/febre-amarela-humanos-primatas-nao-humanos`
- Doses aplicadas pelo PNI, com operações anuais de 2020 a 2026: `/vacinacao/doses-aplicadas-pni-{ano}`

## Implementado nesta etapa

- Catálogo dos recursos oficiais em `GET /api/sources/catalog`.
- Proxy protegido por timeout para consultar o Swagger em `GET /api/sources/swagger`.
- Extração estruturada de parâmetros, resumos e schemas das operações em `GET /api/sources/metadata` (somente rotas de arboviroses e PNI usadas pelo painel).
- Rotas de consulta dos recursos de arboviroses em `GET /api/sources/arboviroses/:disease`.
- Rotas de consulta das doses do PNI em `GET /api/sources/vaccination/:year`.
- Respostas de erro padronizadas quando a fonte oficial estiver indisponível.
- Consulta de municípios pelo IBGE com código oficial e nome.
- Endpoint `GET /api/territories/map` que entrega GeoJSON oficial do IBGE: mapa nacional por UF e mapa municipal da UF selecionada.
- Componente React `MapPanel` com seleção de estado e município diretamente no mapa, além dos seletores convencionais.

## Limitação que ainda precisa ser resolvida

A documentação consultada confirma os caminhos dos recursos, mas a consolidação dos indicadores depende de verificar no Swagger os nomes exatos dos parâmetros e dos campos de resposta. Por isso, as rotas de fonte retornam o conteúdo oficial bruto e as rotas agregadas `/api/indicators` e `/api/compare` permanecem explicitamente como pendentes. Não somar registros sem confirmar a definição de caso, município de residência/notificação, período e classificação final.

## Próxima etapa técnica

1. Consultar `GET /api/sources/metadata` no backend publicado e validar os parâmetros e schemas que a própria API oficial documenta.
2. Mapear os códigos IBGE e campos de UF/município nos registros.
3. Definir contagem de notificações, casos confirmados e óbitos sem misturar conceitos.
4. Integrar vacinação separadamente dos agravos.
5. Implementar agregações estadual e municipal, séries temporais e comparações.
6. Testar com amostras oficiais e registrar data de atualização e fonte em cada visualização.


## Integração SINAN via arquivos oficiais

A API DEMAS e o catálogo CKAN do Portal podem recusar conexões em alguns ambientes. Para não bloquear o projeto, a integração de arboviroses utiliza os arquivos Parquet oficiais publicados no armazenamento S3 do Portal de Dados Abertos do SUS:

- Dengue: `SINAN/Dengue/parquet/DENGBR{ano}.parquet.zip`
- Chikungunya: `SINAN/Chikungunya/parquet/CHIKBR{ano}.parquet.zip`
- Zika: `SINAN/Zikavirus/parquet/ZIKA{ano}.parquet.zip`

O backend lê apenas os campos necessários e mantém agregações em cache em memória por agravo e ano. A seleção territorial utiliza UF e município de residência (`SG_UF` e `ID_MN_RESI`), e não o município da unidade notificadora.

**Definição de casos:** casos prováveis correspondem às notificações suspeitas não descartadas, conforme as notas metodológicas dos conjuntos Sinan/Dengue, Sinan/Febre de Chikungunya e Sinan/Vírus Zika. Duplicidades marcadas para não contagem são excluídas.

**Óbitos:** `EVOLUCAO=2` é contabilizado como óbito pelo agravo; `EVOLUCAO=4` é exibido separadamente como óbito em investigação. Não misturar essas categorias.

**Limite atual:** o painel agrega dengue, chikungunya e zika com arquivos anuais de 2020 a 2026. Vacinação, febre amarela e demais doenças continuam pendentes de mapeamento/integração. A data de atualização dos recursos de 2026 informada pelo Portal é 28/11/2026.
