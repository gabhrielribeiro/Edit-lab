const form = document.getElementById('passwordRecoveryForm');
const message = document.getElementById('formMessage');
const mode = form.dataset.mode;
const submitButton = form.querySelector('button[type="submit"]');
const tokenMatch = window.location.pathname.match(/^\/redefinir-senha\/([^/]+)$/);
const token = tokenMatch ? decodeURIComponent(tokenMatch[1]) : '';

function showMessage(text, isSuccess = false) {
  message.textContent = text;
  message.classList.toggle('success', isSuccess);
}

async function readResponse(response) {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Não foi possível continuar.');
  return data;
}

async function validateResetLink() {
  if (!token) {
    submitButton.disabled = true;
    showMessage('Este link é inválido ou expirou.');
    return;
  }

  try {
    await readResponse(await fetch(`/api/auth/password-reset/${encodeURIComponent(token)}`));
  } catch (error) {
    submitButton.disabled = true;
    showMessage(error.message);
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  submitButton.disabled = true;
  showMessage('');

  try {
    if (mode === 'request') {
      const email = new FormData(form).get('email');
      const data = await readResponse(await fetch('/api/auth/password-reset/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      }));
      form.reset();
      showMessage(data.message, true);
      return;
    }

    const formData = new FormData(form);
    const password = String(formData.get('password') || '');
    if (password !== String(formData.get('passwordConfirmation') || '')) {
      throw new Error('As senhas não coincidem.');
    }

    const data = await readResponse(await fetch(`/api/auth/password-reset/${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    }));
    form.reset();
    showMessage(data.message, true);
  } catch (error) {
    showMessage(error.message);
    submitButton.disabled = false;
  }
});

if (mode === 'reset') validateResetLink();
