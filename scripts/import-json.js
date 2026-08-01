const database = require('../database');

if (!database.isPostgresEnabled()) {
  console.error('Defina DATABASE_URL antes de importar os dados.');
  process.exitCode = 1;
} else {
  database.importJsonStore()
    .then(({ users, projects }) => {
      console.log(`${users} usuário(s) e ${projects} projeto(s) importados para o PostgreSQL.`);
    })
    .catch((error) => {
      console.error('Não foi possível importar os dados.', error);
      process.exitCode = 1;
    })
    .finally(() => database.closeDatabase());
}
