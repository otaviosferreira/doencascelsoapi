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
