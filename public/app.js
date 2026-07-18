const params = new URLSearchParams(window.location.search);
const roomId = params.get('room') || Math.random().toString(36).slice(2, 8);
const name = params.get('name') || `Visitante-${Math.floor(Math.random() * 900 + 100)}`;

const socket = io();
const htmlEditor = document.getElementById('htmlEditor');
const cssEditor = document.getElementById('cssEditor');
const jsEditor = document.getElementById('jsEditor');
const previewFrame = document.getElementById('previewFrame');
const usersList = document.getElementById('usersList');
const roomLabel = document.getElementById('roomLabel');
const statusBox = document.getElementById('statusBox');
const copyLinkBtn = document.getElementById('copyLinkBtn');
const downloadBtn = document.getElementById('downloadBtn');

let isApplyingRemote = false;

function updatePreview() {
  const html = htmlEditor.value;
  const css = cssEditor.value;
  const js = jsEditor.value;

  const source = `
    <!DOCTYPE html>
    <html>
      <head>
        <style>${css}</style>
      </head>
      <body>
        ${html}
        <script>${js}<' + '/script'>
      </body>
    </html>
  `;

  previewFrame.srcdoc = source;
}

function emitCode() {
  socket.emit('code-update', {
    roomId,
    html: htmlEditor.value,
    css: cssEditor.value,
    js: jsEditor.value
  });
}

function renderUsers(users) {
  usersList.innerHTML = '';
  users.forEach((user) => {
    const li = document.createElement('li');
    li.textContent = user;
    usersList.appendChild(li);
  });
}

function applyRemoteState(state) {
  isApplyingRemote = true;
  if (state.html !== undefined) htmlEditor.value = state.html;
  if (state.css !== undefined) cssEditor.value = state.css;
  if (state.js !== undefined) jsEditor.value = state.js;
  setTimeout(() => {
    isApplyingRemote = false;
    updatePreview();
  }, 0);
}

function joinRoom() {
  const url = `${window.location.origin}${window.location.pathname}?room=${roomId}&name=${encodeURIComponent(name)}`;
  window.history.replaceState({}, '', url);
  roomLabel.textContent = roomId;
  statusBox.textContent = `Conectado como ${name} na sala ${roomId}`;
  socket.emit('join-room', { roomId, name });
}

function buildDownloadHtml() {
  const html = htmlEditor.value;
  const css = cssEditor.value;
  const js = jsEditor.value;
  const safeJs = js.replace(/<\/script>/gi, '<\\/script>');

  return `<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Página exportada</title>
    <style>${css}</style>
  </head>
  <body>
    ${html}
    <script>${safeJs}<\/script>
  </body>
</html>`;
}

downloadBtn.addEventListener('click', () => {
  const html = buildDownloadHtml();
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'pagina-exportada.html';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  statusBox.textContent = 'Página baixada com sucesso!';
});

copyLinkBtn.addEventListener('click', async () => {
  const link = `${window.location.origin}${window.location.pathname}?room=${roomId}&name=${encodeURIComponent(name)}`;
  await navigator.clipboard.writeText(link);
  statusBox.textContent = 'Link da sala copiado!';
});

socket.on('connect', joinRoom);

socket.on('room-state', ({ state, users }) => {
  applyRemoteState(state);
  renderUsers(users);
});

socket.on('code-update', (state) => {
  if (!isApplyingRemote) {
    applyRemoteState(state);
  }
});

socket.on('user-joined', ({ name: joinedName }) => {
  statusBox.textContent = `${joinedName} entrou na sala`;
});

socket.on('user-left', ({ name: leftName }) => {
  statusBox.textContent = `${leftName} saiu da sala`;
});

[htmlEditor, cssEditor, jsEditor].forEach((editor) => {
  editor.addEventListener('input', () => {
    updatePreview();
    emitCode();
  });
});

window.addEventListener('load', updatePreview);
