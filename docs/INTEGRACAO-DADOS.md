# Integração de dados oficiais

## Fontes previstas
- Ministério da Saúde — API de Dados Abertos: https://apidadosabertos.saude.gov.br/v1/
- IBGE — API de localidades: https://servicodados.ibge.gov.br/api/v1/localidades/

## Regra de integridade
A aplicação não deve criar, estimar ou preencher números de casos, óbitos ou vacinação sem uma fonte identificável. Enquanto o recurso oficial e seus parâmetros não estiverem confirmados, a API retorna `source_not_configured` e a interface mantém os indicadores sem valores.

## Próxima etapa técnica
1. Catalogar os recursos publicados pela API do Ministério da Saúde.
2. Selecionar conjuntos de dados que possuam doença, período e recorte territorial.
3. Confirmar os nomes dos campos e filtros aceitos em cada recurso.
4. Implementar adaptadores específicos e normalizar respostas.
5. Testar consulta estadual, municipal, série histórica e comparação.
