const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const publicDir = path.join(__dirname, 'public');
const dataFile = process.env.DATA_FILE || path.join(__dirname, 'data', 'store.json');
const rooms = new Map();
const sessions = new Map();
const SESSION_DURATION = 1000 * 60 * 60 * 24 * 7;

function readStore() {
  try {
    const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    return {
      users: Array.isArray(data.users) ? data.users : [],
      projects: Array.isArray(data.projects) ? data.projects : []
    };
  } catch {
    return { users: [], projects: [] };
  }
}

let store = readStore();

function saveStore() {
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  fs.writeFileSync(dataFile, JSON.stringify(store, null, 2), 'utf8');
}

function parseCookies(request) {
  return Object.fromEntries(
    (request.headers.cookie || '')
      .split(';')
      .map((cookie) => cookie.trim())
      .filter(Boolean)
      .map((cookie) => {
        const separator = cookie.indexOf('=');
        return separator === -1
          ? [cookie, '']
          : [cookie.slice(0, separator), decodeURIComponent(cookie.slice(separator + 1))];
      })
  );
}

function getSignedInUser(request) {
  const sessionId = parseCookies(request).sessionId;
  const session = sessions.get(sessionId);

  if (!session || session.expiresAt < Date.now()) {
    if (sessionId) sessions.delete(sessionId);
    return null;
  }

  return store.users.find((user) => user.id === session.userId) || null;
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email };
}

function createSession(response, userId) {
  const sessionId = crypto.randomBytes(32).toString('hex');
  sessions.set(sessionId, { userId, expiresAt: Date.now() + SESSION_DURATION });
  response.cookie('sessionId', sessionId, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: SESSION_DURATION,
    path: '/'
  });
}

function clearSession(request, response) {
  const sessionId = parseCookies(request).sessionId;
  if (sessionId) sessions.delete(sessionId);
  response.clearCookie('sessionId', { path: '/' });
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function passwordMatches(password, savedPassword) {
  const [salt, storedHash] = String(savedPassword).split(':');
  if (!salt || !storedHash) return false;

  const calculatedHash = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(storedHash, 'hex'), Buffer.from(calculatedHash, 'hex'));
}

function requireAuth(request, response, next) {
  const user = getSignedInUser(request);
  if (!user) return response.status(401).json({ error: 'Faça login para continuar.' });
  request.user = user;
  next();
}

function requirePageAuth(request, response, next) {
  if (!getSignedInUser(request)) return response.redirect('/login');
  next();
}

function projectPayload(project) {
  return {
    id: project.id,
    title: project.title,
    html: project.html,
    css: project.css,
    js: project.js,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt
  };
}

function makeProject(ownerId, title = 'Untitled') {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    ownerId,
    title,
    html: '<main class="welcome-card">\n  <h1>Meu projeto</h1>\n  <p>Comece a criar algo incrível.</p>\n</main>',
    css: 'body {\n  margin: 0;\n  min-height: 100vh;\n  display: grid;\n  place-items: center;\n  font-family: Arial, sans-serif;\n  background: #eef2ff;\n}\n\n.welcome-card {\n  padding: 2rem;\n  border-radius: 1rem;\n  background: white;\n  box-shadow: 0 12px 30px rgba(15, 23, 42, .16);\n}',
    js: '',
    createdAt: now,
    updatedAt: now
  };
}

app.use(express.json({ limit: '1mb' }));

app.get('/health', (request, response) => {
  response.status(200).json({ status: 'ok' });
});

app.get('/api/auth/me', (request, response) => {
  const user = getSignedInUser(request);
  response.json({ user: user ? publicUser(user) : null });
});

app.post('/api/auth/register', (request, response) => {
  const name = String(request.body.name || '').trim();
  const email = String(request.body.email || '').trim().toLowerCase();
  const password = String(request.body.password || '');

  if (name.length < 3 || name.length > 40) {
    return response.status(400).json({ error: 'Use um nome entre 3 e 40 caracteres.' });
  }
  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return response.status(400).json({ error: 'Digite um e-mail válido.' });
  }
  if (password.length < 6) {
    return response.status(400).json({ error: 'A senha precisa ter pelo menos 6 caracteres.' });
  }
  if (store.users.some((user) => user.email === email)) {
    return response.status(409).json({ error: 'Este e-mail já está cadastrado.' });
  }

  const user = { id: crypto.randomUUID(), name, email, password: hashPassword(password) };
  store.users.push(user);
  saveStore();
  createSession(response, user.id);
  response.status(201).json({ user: publicUser(user) });
});

app.post('/api/auth/login', (request, response) => {
  const email = String(request.body.email || '').trim().toLowerCase();
  const password = String(request.body.password || '');
  const user = store.users.find((item) => item.email === email);

  if (!user || !passwordMatches(password, user.password)) {
    return response.status(401).json({ error: 'E-mail ou senha incorretos.' });
  }

  createSession(response, user.id);
  response.json({ user: publicUser(user) });
});

app.post('/api/auth/logout', (request, response) => {
  clearSession(request, response);
  response.status(204).end();
});

app.get('/api/projects', requireAuth, (request, response) => {
  const projects = store.projects
    .filter((project) => project.ownerId === request.user.id)
    .sort((first, second) => new Date(second.updatedAt) - new Date(first.updatedAt))
    .map(projectPayload);
  response.json({ projects });
});

app.post('/api/projects', requireAuth, (request, response) => {
  const title = String(request.body.title || 'Untitled').trim().slice(0, 80) || 'Untitled';
  const project = makeProject(request.user.id, title);
  store.projects.push(project);
  saveStore();
  response.status(201).json({ project: projectPayload(project) });
});

app.get('/api/projects/:projectId', requireAuth, (request, response) => {
  const project = store.projects.find((item) => item.id === request.params.projectId && item.ownerId === request.user.id);
  if (!project) return response.status(404).json({ error: 'Projeto não encontrado.' });
  response.json({ project: projectPayload(project) });
});

app.put('/api/projects/:projectId', requireAuth, (request, response) => {
  const project = store.projects.find((item) => item.id === request.params.projectId && item.ownerId === request.user.id);
  if (!project) return response.status(404).json({ error: 'Projeto não encontrado.' });

  const fields = ['html', 'css', 'js'];
  for (const field of fields) {
    if (request.body[field] !== undefined) {
      if (typeof request.body[field] !== 'string') {
        return response.status(400).json({ error: `O campo ${field} precisa ser texto.` });
      }
      project[field] = request.body[field];
    }
  }

  if (request.body.title !== undefined) {
    const title = String(request.body.title).trim().slice(0, 80);
    if (!title) return response.status(400).json({ error: 'O título não pode ficar vazio.' });
    project.title = title;
  }

  project.updatedAt = new Date().toISOString();
  saveStore();
  response.json({ project: projectPayload(project) });
});

app.get('/', (request, response) => {
  response.redirect('/login');
});

app.get('/login', (request, response) => {
  response.sendFile(path.join(publicDir, 'login.html'));
});

app.get('/cadastro', (request, response) => {
  response.sendFile(path.join(publicDir, 'cadastro.html'));
});

app.get('/dashboard', requirePageAuth, (request, response) => {
  response.sendFile(path.join(publicDir, 'dashboard.html'));
});

app.get('/p/:projectId', requirePageAuth, (request, response) => {
  response.sendFile(path.join(publicDir, 'index.html'));
});

app.use(express.static(publicDir, { index: false }));

app.use('/api', (request, response) => {
  response.status(404).json({ error: 'Rota não encontrada.' });
});

app.get('*', (request, response) => {
  response.redirect(getSignedInUser(request) ? '/dashboard' : '/login');
});

io.on('connection', (socket) => {
  socket.on('join-room', ({ roomId, name }) => {
    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.name = name || 'Visitante';

    const roomState = rooms.get(roomId) || { html: '', css: '', js: '', users: [] };
    rooms.set(roomId, roomState);

    if (!roomState.users.includes(socket.data.name)) {
      roomState.users.push(socket.data.name);
    }

    socket.emit('room-state', {
      roomId,
      state: roomState,
      users: roomState.users
    });

    socket.to(roomId).emit('user-joined', { name: socket.data.name });
  });

  socket.on('code-update', ({ roomId, html, css, js }) => {
    const roomState = rooms.get(roomId) || { html: '', css: '', js: '', users: [] };
    roomState.html = html;
    roomState.css = css;
    roomState.js = js;
    rooms.set(roomId, roomState);

    socket.to(roomId).emit('code-update', { html, css, js });
  });

  socket.on('disconnect', () => {
    const roomId = socket.data.roomId;
    const name = socket.data.name;
    if (!roomId || !name) return;

    const roomState = rooms.get(roomId);
    if (!roomState) return;

    roomState.users = roomState.users.filter((user) => user !== name);
    if (roomState.users.length === 0) rooms.delete(roomId);
    else io.to(roomId).emit('user-left', { name });
  });
});

function startServer() {
  const port = process.env.PORT || 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`Servidor rodando em http://0.0.0.0:${port}`);
  });
}

if (require.main === module) startServer();

module.exports = { app, server, io, startServer };
