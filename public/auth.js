const form = document.getElementById('authForm');
const message = document.getElementById('formMessage');
const nextPath = new URLSearchParams(window.location.search).get('next');
const safeNextPath = nextPath && nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : null;

document.querySelectorAll('.auth-switch a').forEach((link) => {
  if (!safeNextPath) return;
  const url = new URL(link.href);
  url.searchParams.set('next', safeNextPath);
  link.href = url.pathname + url.search;
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button[type="submit"]');
  const mode = form.dataset.mode;
  const body = Object.fromEntries(new FormData(form));

  message.textContent = '';
  button.disabled = true;

  try {
    const response = await fetch(`/api/auth/${mode === 'register' ? 'register' : 'login'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Não foi possível continuar.');
    message.classList.add('success');
    message.textContent = 'Tudo certo! Abrindo seus projetos...';
    window.location.assign(safeNextPath || '/dashboard');
  } catch (error) {
    message.classList.remove('success');
    message.textContent = error.message;
    button.disabled = false;
  }
});
