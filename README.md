# Saúde em Dados

Plataforma web para explorar indicadores públicos de saúde no Brasil, com recortes por estado e município, filtros por doença e período, comparação territorial e visualizações.

## Arquitetura sem banco de dados

A aplicação funciona sem Supabase ou outro banco de dados obrigatório. O frontend (Vercel) consome a API (Render), e o backend consulta as fontes públicas, normaliza os resultados e mantém caches temporários em memória. Não configure credenciais de banco para executar ou publicar a aplicação. Se futuramente for necessário persistir histórico próprio, isso deverá ser introduzido como recurso opcional, sem bloquear as consultas às fontes públicas.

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

Configure as variáveis conforme os arquivos `.env.example` de cada aplicação.

## Testes

```bash
cd backend
npm install
npm test
```

O workflow do GitHub Actions também executa os testes básicos da API e a compilação do frontend a cada push na branch `main` e em pull requests.

## Série de vacinação integrada

O painel de vacinação oferece o período de 2010 a 2026: dados agregados do SI-PNI para 2010–2019 e microdados de doses aplicadas para 2020–2026. As duas fases possuem estruturas e bases territoriais diferentes; os resultados devem ser analisados separadamente e não somados como uma série homogênea. A disponibilidade efetiva de cada partição depende da fonte e é informada pela API.

## Observação sobre os dados

A interface separa claramente dados reais, indisponibilidade da fonte e dados ainda não integrados. Não apresenta valores fictícios como se fossem estatísticas oficiais. A integração com os endpoints específicos do Ministério da Saúde deve ser validada com a documentação e os recursos disponíveis na API.

## Publicação

- Frontend: Vercel (raiz de projeto `frontend`).
- Backend: Render (raiz de projeto `backend`).

O frontend deve receber `VITE_API_URL` com a URL pública do backend acrescida de `/api`. No backend, configure `FRONTEND_ORIGIN` com o domínio do frontend.
