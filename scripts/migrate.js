const database = require('../database');

if (!database.isPostgresEnabled()) {
  console.error('Defina DATABASE_URL antes de executar a migração.');
  process.exitCode = 1;
} else {
  database.initializeDatabase()
    .then(() => {
      console.log('Estrutura do PostgreSQL criada com sucesso.');
    })
    .catch((error) => {
      console.error('Não foi possível criar a estrutura do PostgreSQL.', error);
      process.exitCode = 1;
    })
    .finally(() => database.closeDatabase());
}
