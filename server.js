const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { Server } = require('socket.io');
const database = require('./database');
const { sendPasswordResetEmail, verifyEmailTransport } = require('./email');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const publicDir = path.join(__dirname, 'public');
const rooms = new Map();
const sessions = new Map();
const SESSION_DURATION = 1000 * 60 * 60 * 24 * 7;
const PASSWORD_RESET_DURATION = 1000 * 60 * 60;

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

async function getSignedInUser(request) {
  const sessionId = parseCookies(request).sessionId;
  const session = sessions.get(sessionId);

  if (!session || session.expiresAt < Date.now()) {
    if (sessionId) sessions.delete(sessionId);
    return null;
  }

  return database.findUserById(session.userId);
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

function clearUserSessions(userId) {
  for (const [sessionId, session] of sessions) {
    if (session.userId === userId) sessions.delete(sessionId);
  }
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

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function resetPasswordUrl(request, token) {
  const configuredUrl = String(process.env.APP_URL || '').trim().replace(/\/$/, '');
  const origin = configuredUrl || `${request.protocol}://${request.get('host')}`;
  return `${origin}/redefinir-senha/${encodeURIComponent(token)}`;
}

function asyncRoute(handler) {
  return (request, response, next) => Promise.resolve(handler(request, response, next)).catch(next);
}

function requireAuth(request, response, next) {
  getSignedInUser(request)
    .then((user) => {
      if (!user) {
        response.status(401).json({ error: 'Faça login para continuar.' });
        return;
      }
      request.user = user;
      next();
    })
    .catch(next);
}

function requirePageAuth(request, response, next) {
  getSignedInUser(request)
    .then((user) => {
      if (!user) {
        response.redirect('/login');
        return;
      }
      request.user = user;
      next();
    })
    .catch(next);
}

function projectPayload(project) {
  return {
    id: project.id,
    title: project.title,
    html: project.html,
    css: project.css,
    js: project.js,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    ...(project.access ? { access: project.access } : {})
  };
}

function makeProject(ownerId, title = 'Untitled') {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    ownerId,
    shareToken: crypto.randomBytes(24).toString('hex'),
    title,
    html: '<main class="welcome-card">\n  <h1>Meu projeto</h1>\n  <p>Comece a criar algo incrível.</p>\n</main>',
    css: 'body {\n  margin: 0;\n  min-height: 100vh;\n  display: grid;\n  place-items: center;\n  font-family: Arial, sans-serif;\n  background: #eef2ff;\n}\n\n.welcome-card {\n  padding: 2rem;\n  border-radius: 1rem;\n  background: white;\n  box-shadow: 0 12px 30px rgba(15, 23, 42, .16);\n}',
    js: '',
    createdAt: now,
    updatedAt: now
  };
}

function makeProjectCopy(ownerId, sourceProject) {
  const now = new Date().toISOString();
  const sourceTitle = String(sourceProject.title || 'Untitled').trim() || 'Untitled';

  return {
    id: crypto.randomUUID(),
    ownerId,
    shareToken: crypto.randomBytes(24).toString('hex'),
    title: `Cópia de ${sourceTitle}`.slice(0, 80),
    html: sourceProject.html,
    css: sourceProject.css,
    js: sourceProject.js,
    createdAt: now,
    updatedAt: now
  };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildPublishedProjectPage(project) {
  const html = String(project.html || '');
  const css = String(project.css || '');
  const js = String(project.js || '').replace(/<\/script>/gi, '<\\/script>');
  const remixControl = `<a class="edito-cab-remix-link" href="/remix/${encodeURIComponent(project.id)}">Fazer uma cópia</a>
<style>
  .edito-cab-remix-link {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 2147483647;
    padding: 8px 12px;
    border-radius: 8px;
    background: #2563eb;
    color: #fff;
    font: 600 14px/1.2 Arial, sans-serif;
    text-decoration: none;
    box-shadow: 0 8px 24px rgba(2, 6, 23, .35);
  }
  .edito-cab-remix-link:hover { background: #1d4ed8; }
</style>`;
  const hasFullStructure = /<!doctype html>/i.test(html) || /<html[\s>]/i.test(html);
  const hasStyleTag = /<style[\s>]/i.test(html);
  const hasCssLinkTag = /<link[^>]+rel=["']stylesheet["'][^>]*>/i.test(html);
  const hasScriptTag = /<script[\s>]/i.test(html);

  if (hasFullStructure) {
    let output = html;

    if (css && !hasStyleTag && !hasCssLinkTag) {
      output = /<\/head>/i.test(output)
        ? output.replace(/<\/head>/i, `<style>${css}</style>\n</head>`)
        : `${output}\n<style>${css}</style>`;
    }

    if (js && !hasScriptTag) {
      output = /<\/body>/i.test(output)
        ? output.replace(/<\/body>/i, `<script>${js}<\/script>\n</body>`)
        : `${output}\n<script>${js}<\/script>`;
    }

    return /<\/body>/i.test(output)
      ? output.replace(/<\/body>/i, `${remixControl}\n</body>`)
      : `${output}\n${remixControl}`;
  }

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(project.title || 'Página criada no Edito Cab')}</title>
    ${css ? `<style>${css}</style>` : ''}
  </head>
  <body>
    ${html}
    ${js ? `<script>${js}<\/script>` : ''}
    ${remixControl}
  </body>
</html>`;
}

app.use(express.json({ limit: '1mb' }));

app.get('/health', (request, response) => {
  response.status(200).json({
    status: 'ok',
    database: database.isPostgresEnabled() ? 'postgresql' : 'json'
  });
});

app.get('/api/auth/me', asyncRoute(async (request, response) => {
  const user = await getSignedInUser(request);
  response.json({ user: user ? publicUser(user) : null });
}));

app.post('/api/auth/register', asyncRoute(async (request, response) => {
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
  if (await database.findUserByEmail(email)) {
    return response.status(409).json({ error: 'Este e-mail já está cadastrado.' });
  }

  const user = { id: crypto.randomUUID(), name, email, password: hashPassword(password) };
  try {
    await database.createUser(user);
  } catch (error) {
    if (error.code === '23505') {
      return response.status(409).json({ error: 'Este e-mail já está cadastrado.' });
    }
    throw error;
  }
  createSession(response, user.id);
  response.status(201).json({ user: publicUser(user) });
}));

app.post('/api/auth/login', asyncRoute(async (request, response) => {
  const email = String(request.body.email || '').trim().toLowerCase();
  const password = String(request.body.password || '');
  const user = await database.findUserByEmail(email);

  if (!user || !passwordMatches(password, user.password)) {
    return response.status(401).json({ error: 'E-mail ou senha incorretos.' });
  }

  createSession(response, user.id);
  response.json({ user: publicUser(user) });
}));

app.post('/api/auth/password-reset/request', asyncRoute(async (request, response) => {
  const email = String(request.body.email || '').trim().toLowerCase();
  const message = 'Se houver uma conta com este e-mail, enviaremos um link de recuperação.';

  if (!/^\S+@\S+\.\S+$/.test(email)) {
    return response.status(400).json({ error: 'Digite um e-mail válido.' });
  }

  const user = await database.findUserByEmail(email);
  if (!user) return response.json({ message });

  const token = crypto.randomBytes(32).toString('base64url');
  await database.createPasswordResetToken({
    id: crypto.randomUUID(),
    userId: user.id,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + PASSWORD_RESET_DURATION).toISOString()
  });

  try {
    await sendPasswordResetEmail({ to: user.email, resetUrl: resetPasswordUrl(request, token) });
  } catch (error) {
    console.error('Não foi possível enviar o e-mail de recuperação:', error);
  }

  response.json({ message });
}));

app.get('/api/auth/password-reset/:token', asyncRoute(async (request, response) => {
  const token = String(request.params.token || '');
  const resetToken = await database.findValidPasswordResetToken(hashToken(token));
  if (!resetToken) return response.status(400).json({ error: 'Este link é inválido ou expirou.' });
  response.json({ valid: true });
}));

app.post('/api/auth/password-reset/:token', asyncRoute(async (request, response) => {
  const token = String(request.params.token || '');
  const password = String(request.body.password || '');
  if (password.length < 6) {
    return response.status(400).json({ error: 'A nova senha precisa ter pelo menos 6 caracteres.' });
  }

  const user = await database.resetPasswordWithToken(hashToken(token), hashPassword(password));
  if (!user) return response.status(400).json({ error: 'Este link é inválido, expirou ou já foi utilizado.' });

  clearUserSessions(user.id);
  response.json({ message: 'Senha redefinida com sucesso. Entre com sua nova senha.' });
}));

app.post('/api/auth/logout', (request, response) => {
  clearSession(request, response);
  response.status(204).end();
});

app.get('/api/projects', requireAuth, asyncRoute(async (request, response) => {
  const projects = (await database.listProjectsForUser(request.user.id)).map(projectPayload);
  response.json({ projects });
}));

app.post('/api/projects', requireAuth, asyncRoute(async (request, response) => {
  const title = String(request.body.title || 'Untitled').trim().slice(0, 80) || 'Untitled';
  const project = await database.createProject(makeProject(request.user.id, title));
  response.status(201).json({ project: projectPayload(project) });
}));

app.post('/api/projects/:projectId/copy', requireAuth, asyncRoute(async (request, response) => {
  const sourceProject = await database.findProjectById(request.params.projectId);
  if (!sourceProject) return response.status(404).json({ error: 'Projeto não encontrado.' });

  const copiedProject = await database.createProject(makeProjectCopy(request.user.id, sourceProject));
  response.status(201).json({ project: projectPayload(copiedProject) });
}));

app.post('/api/projects/:projectId/collaboration-link', requireAuth, asyncRoute(async (request, response) => {
  const project = await database.ensureProjectShareToken(
    request.params.projectId,
    request.user.id,
    crypto.randomBytes(24).toString('hex')
  );
  if (!project) return response.status(404).json({ error: 'Projeto não encontrado.' });

  response.json({ path: `/colaborar/${project.shareToken}` });
}));

app.get('/api/projects/:projectId', requireAuth, asyncRoute(async (request, response) => {
  const project = await database.findProjectByIdForUser(request.params.projectId, request.user.id);
  if (!project) return response.status(404).json({ error: 'Projeto não encontrado.' });
  response.json({ project: projectPayload(project) });
}));

app.put('/api/projects/:projectId', requireAuth, asyncRoute(async (request, response) => {
  const project = await database.findProjectByIdForUser(request.params.projectId, request.user.id);
  if (!project) return response.status(404).json({ error: 'Projeto não encontrado.' });

  const fields = ['html', 'css', 'js'];
  const changes = {};
  for (const field of fields) {
    if (request.body[field] !== undefined) {
      if (typeof request.body[field] !== 'string') {
        return response.status(400).json({ error: `O campo ${field} precisa ser texto.` });
      }
      changes[field] = request.body[field];
    }
  }

  if (request.body.title !== undefined) {
    const title = String(request.body.title).trim().slice(0, 80);
    if (!title) return response.status(400).json({ error: 'O título não pode ficar vazio.' });
    changes.title = title;
  }

  const savedProject = await database.updateProject(request.params.projectId, request.user.id, changes);
  response.json({ project: projectPayload(savedProject) });
}));

app.get('/', (request, response) => {
  response.redirect('/login');
});

app.get('/login', (request, response) => {
  response.sendFile(path.join(publicDir, 'login.html'));
});

app.get('/cadastro', (request, response) => {
  response.sendFile(path.join(publicDir, 'cadastro.html'));
});

app.get('/esqueci-minha-senha', (request, response) => {
  response.sendFile(path.join(publicDir, 'forgot-password.html'));
});

app.get('/redefinir-senha/:token', (request, response) => {
  response.sendFile(path.join(publicDir, 'reset-password.html'));
});

app.get('/dashboard', requirePageAuth, (request, response) => {
  response.sendFile(path.join(publicDir, 'dashboard.html'));
});

app.get('/pagina/:projectId', asyncRoute(async (request, response) => {
  const project = await database.findProjectById(request.params.projectId);
  if (!project) return response.status(404).send('Página não encontrada.');

  response.type('html').send(buildPublishedProjectPage(project));
}));

app.get('/remix/:projectId', asyncRoute(async (request, response) => {
  const project = await database.findProjectById(request.params.projectId);
  if (!project) return response.status(404).send('Projeto não encontrado.');

  const user = await getSignedInUser(request);
  if (!user) {
    return response.redirect(`/login?next=${encodeURIComponent(request.originalUrl)}`);
  }

  response.sendFile(path.join(publicDir, 'index.html'));
}));

app.get('/colaborar/:shareToken', asyncRoute(async (request, response) => {
  const project = await database.findProjectByShareToken(request.params.shareToken);
  if (!project) return response.status(404).send('Link de colaboração não encontrado.');

  const user = await getSignedInUser(request);
  if (!user) {
    return response.redirect(`/login?next=${encodeURIComponent(request.originalUrl)}`);
  }

  await database.addProjectCollaborator(project.id, user.id);
  response.redirect(`/p/${project.id}`);
}));

app.get('/p/:projectId', requirePageAuth, asyncRoute(async (request, response) => {
  const project = await database.findProjectByIdForUser(request.params.projectId, request.user.id);
  if (!project) return response.redirect('/dashboard');
  response.sendFile(path.join(publicDir, 'index.html'));
}));

app.use(express.static(publicDir, { index: false }));

app.use('/api', (request, response) => {
  response.status(404).json({ error: 'Rota não encontrada.' });
});

app.get('*', asyncRoute(async (request, response) => {
  response.redirect((await getSignedInUser(request)) ? '/dashboard' : '/login');
}));

app.use((error, request, response, next) => {
  console.error('Erro na aplicação:', error);
  response.status(500).json({ error: 'Não foi possível acessar os dados do projeto.' });
});

io.on('connection', (socket) => {
  socket.on('join-room', async ({ roomId, name } = {}) => {
    if (typeof roomId !== 'string' || !roomId) return;

    const signedInUser = await getSignedInUser({ headers: socket.handshake.headers });
    let memberName = String(signedInUser?.name || name || 'Visitante').slice(0, 40);
    let roomState = rooms.get(roomId);

    if (roomId.startsWith('project-')) {
      const projectId = roomId.slice('project-'.length);
      const project = signedInUser && await database.findProjectByIdForUser(projectId, signedInUser.id);

      if (!project) {
        socket.emit('room-error', { error: 'Você não tem acesso a esta colaboração.' });
        return;
      }

      memberName = signedInUser.name;
      roomState = roomState || {
        html: project.html,
        css: project.css,
        js: project.js,
        users: []
      };
    } else {
      roomState = roomState || { html: '', css: '', js: '', users: [] };
    }

    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.name = memberName;
    rooms.set(roomId, roomState);

    if (!roomState.users.includes(memberName)) {
      roomState.users.push(memberName);
    }

    socket.emit('room-state', {
      roomId,
      state: roomState,
      users: roomState.users
    });

    socket.to(roomId).emit('user-joined', { name: memberName, users: roomState.users });
  });

  socket.on('code-update', ({ roomId, html, css, js } = {}) => {
    if (
      roomId !== socket.data.roomId ||
      !rooms.has(roomId) ||
      typeof html !== 'string' ||
      typeof css !== 'string' ||
      typeof js !== 'string'
    ) return;

    const roomState = rooms.get(roomId);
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
    else io.to(roomId).emit('user-left', { name, users: roomState.users });
  });
});

async function startServer() {
  await database.initializeDatabase();
  const port = process.env.PORT || 3000;
  return new Promise((resolve, reject) => {
    const handleError = (error) => {
      server.off('listening', handleListening);
      reject(error);
    };
    const handleListening = () => {
      server.off('error', handleError);
      console.log(`Servidor rodando em http://0.0.0.0:${port}`);
      verifyEmailTransport()
        .then(() => console.log('SMTP verificado: e-mails de recuperação estão prontos para envio.'))
        .catch((error) => console.warn(`SMTP indisponível: ${error.message}`));
      resolve(server);
    };

    server.once('error', handleError);
    server.once('listening', handleListening);
    server.listen(port, '0.0.0.0');
  });
}

if (require.main === module) {
  startServer().catch((error) => {
    console.error('Não foi possível iniciar o servidor:', error);
    process.exitCode = 1;
  });
}

module.exports = { app, server, io, startServer };
