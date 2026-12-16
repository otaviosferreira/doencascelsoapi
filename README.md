# Saúde em Dados

Plataforma web para explorar indicadores públicos de saúde no Brasil, com recortes por estado e município, filtros por doença e período, comparação territorial e visualizações.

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
``

### Frontend
```bash
cd frontend
npm install
npm run dev
``

Configure as variáveis conforme os arquivos `.env.example` de cada aplicação.

## Observação sobre os dados

A interface separa claramente dados reais, indisponibilidade da fonte e dados ainda não integrados. Não apresenta valores fictícios como se fossem estatísticas oficiais. A integração com os endpoints específicos do Ministério da Saúde deve ser validada com a documentação e os recursos disponíveis na API.

## Publicação

- Frontend: Vercel (raiz de projeto `frontend`).
- Backend: Render (raiz de projeto `backend`).
