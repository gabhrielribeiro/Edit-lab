const nodemailer = require('nodemailer');

let transport;
let isPreviewTransport = false;

function hasSmtpConfiguration() {
  return Boolean(process.env.SMTP_URL || process.env.SMTP_HOST);
}

function smtpIsSecure() {
  return String(process.env.SMTP_SECURE || '').toLowerCase() === 'true';
}

function getTransport() {
  if (transport) return transport;

  if (process.env.SMTP_URL) {
    transport = nodemailer.createTransport(process.env.SMTP_URL);
    return transport;
  }

  if (process.env.SMTP_HOST) {
    const port = Number(process.env.SMTP_PORT || 587);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: smtpIsSecure(),
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD || '' }
        : undefined
    });
    return transport;
  }

  isPreviewTransport = true;
  transport = nodemailer.createTransport({ jsonTransport: true });
  return transport;
}

async function sendPasswordResetEmail({ to, resetUrl }) {
  const info = await getTransport().sendMail({
    from: process.env.EMAIL_FROM || 'EDITO CAB <no-reply@edito-cab.local>',
    to,
    subject: 'Redefina sua senha do EDITO CAB',
    text: `Recebemos um pedido para redefinir sua senha. Use este link em até uma hora: ${resetUrl}`,
    html: `<p>Recebemos um pedido para redefinir sua senha.</p><p><a href="${resetUrl}">Redefinir minha senha</a></p><p>Este link expira em uma hora e só pode ser usado uma vez.</p>`
  });

  if (isPreviewTransport) {
    console.warn('SMTP não configurado: o e-mail de recuperação não foi entregue. Configure SMTP_URL ou SMTP_HOST para enviar e-mails.');
  }

  return info;
}

async function verifyEmailTransport() {
  if (!hasSmtpConfiguration()) {
    throw new Error('SMTP não configurado. Defina SMTP_URL ou SMTP_HOST no arquivo .env.');
  }

  await getTransport().verify();
}

module.exports = { sendPasswordResetEmail, verifyEmailTransport };
