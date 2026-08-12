const { verifyEmailTransport } = require('../email');

verifyEmailTransport()
  .then(() => console.log('SMTP verificado com sucesso.'))
  .catch((error) => {
    console.error(`Não foi possível verificar o SMTP: ${error.message}`);
    process.exitCode = 1;
  });
