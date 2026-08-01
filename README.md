# EDITO CAB

## PostgreSQL

1. Crie um banco PostgreSQL chamado `edito_cab`.
2. Copie `.env.example` para `.env` e preencha a URL de conexão.
3. Execute `npm run db:migrate` para criar as tabelas e o índice.
4. Caso queira levar os dados atuais de `data/store.json`, execute `npm run db:import-json` uma única vez.
5. Inicie o projeto com `npm start`.

Com `DATABASE_URL` configurada, o servidor usa PostgreSQL e cria a estrutura automaticamente na primeira conexão. Sem essa variável, ele mantém o armazenamento JSON apenas para desenvolvimento local e testes.

### Estrutura

- `users`: contas, e-mail único e hash da senha.
- `projects`: projetos HTML, CSS e JavaScript vinculados ao respectivo usuário.
- `projects_owner_updated_at_idx`: índice para carregar rapidamente os projetos do usuário por data de atualização.
