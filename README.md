# Saúde em Dados

Plataforma web para explorar indicadores públicos de saúde no Brasil, com recortes por estado e município, filtros por doença e período, comparação territorial e visualizações.

## Arquitetura

O frontend (Vercel) consome a API Node.js (Render). O backend consulta e agrega as fontes oficiais do Ministério da Saúde e do IBGE. O Supabase (PostgreSQL) armazena o catálogo de doenças, as consultas epidemiológicas e o histórico resumido dos resultados.

A conexão PostgreSQL é feita exclusivamente pelo backend usando `DATABASE_URL`. Essa variável deve existir apenas no ambiente do Render e no arquivo `.env` local (nunca no frontend, no Git ou em variáveis `VITE_*`). O banco mantém registros agregados e metadados de origem; não armazena microdados individuais de saúde. Se o banco estiver temporariamente indisponível, as consultas às fontes oficiais continuam respondendo, mas o histórico não será persistido.

A rota `GET /api/health` informa se o banco está configurado e conectado. A rota `GET /api/history?limit=30` retorna até 100 consultas recentes e seus resultados resumidos.

## Estrutura

- `frontend/`: aplicação React + Vite.
- `backend/`: API Node.js + Express, responsável por centralizar integrações e normalizar dados.
- `docs/`: documentação técnica e decisões de integração.

## Desenvolvimento

Requisitos: Node.js 20 ou superior.

### Backend

```bash
cd backend
npm install
npm run dev
```

### Frontend

```bash
cd frontend
npm install
npm run dev
```

Configure as variáveis conforme os arquivos `.env.example` de cada aplicação. No backend, defina `DATABASE_URL` com a connection string **Session pooler** do Supabase, mantendo a senha somente no ambiente do Render ou no `.env` local.

## Testes

```bash
cd backend
npm install
npm test
```

O workflow do GitHub Actions também executa os testes básicos da API e a compilação do frontend a cada push na branch `main` e em pull requests. O banco é opcional em desenvolvimento/testes; no Render, configure `DATABASE_URL` para habilitar a persistência.

## Série de vacinação integrada

O painel de vacinação oferece o período de 2010 a 2026: dados agregados do SI-PNI para 2010–2019 e microdados de doses aplicadas para 2020–2026. As duas fases possuem estruturas e bases territoriais diferentes; os resultados devem ser analisados separadamente e não somados como uma série homogênea. A disponibilidade efetiva de cada partição depende da fonte e é informada pela API.

## Série epidemiológica SINAN 2010–2026

A consulta epidemiológica integra dengue (2010–2026), chikungunya (2014–2026) e zika (2015–2026), respeitando o início de cada série. Para 2010–2024, a API lê os arquivos CSV anuais do Portal de Dados Abertos do SUS; para 2025–2026, utiliza os arquivos Parquet publicados no mesmo portal. A agregação territorial usa município e UF de residência. Os dados podem ser revisados pelo Ministério da Saúde e os totais históricos devem ser interpretados conforme as notas metodológicas de cada agravo.

A rota `GET /api/sources/sinan/catalog` informa a cobertura temporal por doença. Os anos anteriores ao início de uma doença não são convertidos em zero.

## Observação sobre os dados

A interface separa claramente dados reais, indisponibilidade da fonte e dados ainda não integrados. Não apresenta valores fictícios como se fossem estatísticas oficiais. A integração com os endpoints específicos do Ministério da Saúde deve ser validada com a documentação e os recursos disponíveis na API.

## Publicação

- Frontend: Vercel (raiz de projeto `frontend`).
- Backend: Render (raiz de projeto `backend`).

O frontend deve receber `VITE_API_URL` com a URL pública do backend acrescida de `/api`. No backend, configure `FRONTEND_ORIGIN` com o domínio do frontend.
