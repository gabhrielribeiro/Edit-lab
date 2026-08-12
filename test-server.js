const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');

const testDataFile = path.join(__dirname, 'data', 'test-store.json');
process.env.DATA_FILE = testDataFile;
fs.rmSync(testDataFile, { force: true });

const { app } = require('./server');
const database = require('./database');

test.after(() => {
  fs.rmSync(testDataFile, { force: true });
});

test('GET / direciona visitantes para login', async () => {
  const response = await request(app).get('/');
  assert.equal(response.status, 302);
  assert.equal(response.headers.location, '/login');
});

test('GET /health returns ok', async () => {
  const response = await request(app).get('/health');
  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'ok');
});

test('cadastro, criação e salvamento de projeto funcionam', async () => {
  const agent = request.agent(app);
  const registration = await agent
    .post('/api/auth/register')
    .send({ name: 'Ana Silva', email: 'ana@example.com', password: 'senha-segura' });

  assert.equal(registration.status, 201);
  assert.equal(registration.body.user.name, 'Ana Silva');
  assert.match(registration.headers['set-cookie'][0], /sessionId=/);

  const created = await agent.post('/api/projects').send({ title: 'Meu site' });
  assert.equal(created.status, 201);
  assert.equal(created.body.project.title, 'Meu site');

  const projectId = created.body.project.id;
  const saved = await agent.put(`/api/projects/${projectId}`).send({
    title: 'Portfólio da Ana',
    html: '<h1>Olá</h1>',
    css: 'h1 { color: purple; }',
    js: 'console.log("ok")'
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.project.title, 'Portfólio da Ana');
  assert.equal(saved.body.project.html, '<h1>Olá</h1>');

  const list = await agent.get('/api/projects');
  assert.equal(list.status, 200);
  assert.equal(list.body.projects.length, 1);

  const editor = await agent.get(`/p/${projectId}`);
  assert.equal(editor.status, 200);
  assert.match(editor.text, /EDITO CAB/);

  const publishedPage = await request(app).get(`/pagina/${projectId}`);
  assert.equal(publishedPage.status, 200);
  assert.match(publishedPage.text, /<h1>Olá<\/h1>/);
  assert.match(publishedPage.text, /h1 \{ color: purple; \}/);
  assert.match(publishedPage.text, /console\.log\("ok"\)/);
});

test('uma cópia é criada para outro usuário sem alterar o projeto original', async () => {
  const owner = request.agent(app);
  const copier = request.agent(app);

  await owner
    .post('/api/auth/register')
    .send({ name: 'Bruno Souza', email: 'bruno@example.com', password: 'senha-segura' })
    .expect(201);

  const source = await owner.post('/api/projects').send({ title: 'Página original' }).expect(201);
  const sourceId = source.body.project.id;
  const originalContent = {
    html: '<main><h1>Original</h1></main>',
    css: 'main { color: teal; }',
    js: 'console.log("original")'
  };
  await owner.put(`/api/projects/${sourceId}`).send(originalContent).expect(200);

  await copier
    .post('/api/auth/register')
    .send({ name: 'Carla Lima', email: 'carla@example.com', password: 'senha-segura' })
    .expect(201);

  const copied = await copier.post(`/api/projects/${sourceId}/copy`).expect(201);
  const copiedProject = copied.body.project;
  assert.notEqual(copiedProject.id, sourceId);
  assert.equal(copiedProject.title, 'Cópia de Página original');
  assert.equal(copiedProject.html, originalContent.html);
  assert.equal(copiedProject.css, originalContent.css);
  assert.equal(copiedProject.js, originalContent.js);

  await copier.put(`/api/projects/${copiedProject.id}`).send({ html: '<h1>Cópia editada</h1>' }).expect(200);
  const original = await owner.get(`/api/projects/${sourceId}`).expect(200);
  assert.deepEqual(
    { html: original.body.project.html, css: original.body.project.css, js: original.body.project.js },
    originalContent
  );

  const publishedPage = await request(app).get(`/pagina/${sourceId}`).expect(200);
  assert.match(publishedPage.text, new RegExp(`/remix/${sourceId}`));
  assert.match(publishedPage.text, /Fazer uma cópia/);

  const remixForVisitor = await request(app).get(`/remix/${sourceId}`);
  assert.equal(remixForVisitor.status, 302);
  assert.equal(remixForVisitor.headers.location, `/login?next=${encodeURIComponent(`/remix/${sourceId}`)}`);

  const remixForCopier = await copier.get(`/remix/${sourceId}`);
  assert.equal(remixForCopier.status, 200);
  assert.match(remixForCopier.text, /EDITO CAB/);
});

test('fazer uma cópia exige autenticação', async () => {
  const response = await request(app).post('/api/projects/projeto-inexistente/copy');
  assert.equal(response.status, 401);
});

test('recuperação de senha aceita apenas token válido e o invalida após uso', async () => {
  const email = 'recuperar@example.com';
  const oldPassword = 'senha-antiga';
  const newPassword = 'senha-nova';
  const registration = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Gabriela Melo', email, password: oldPassword })
    .expect(201);

  const loginPage = await request(app).get('/login').expect(200);
  assert.match(loginPage.text, /Esqueci minha senha/);

  const genericMessage = 'Se houver uma conta com este e-mail, enviaremos um link de recuperação.';
  const knownRequest = await request(app)
    .post('/api/auth/password-reset/request')
    .send({ email })
    .expect(200);
  const unknownRequest = await request(app)
    .post('/api/auth/password-reset/request')
    .send({ email: 'naoexiste@example.com' })
    .expect(200);
  assert.equal(knownRequest.body.message, genericMessage);
  assert.equal(unknownRequest.body.message, genericMessage);

  const token = crypto.randomBytes(32).toString('base64url');
  await database.createPasswordResetToken({
    id: crypto.randomUUID(),
    userId: registration.body.user.id,
    tokenHash: crypto.createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 60_000).toISOString()
  });

  await request(app).get('/esqueci-minha-senha').expect(200);
  await request(app).get(`/redefinir-senha/${token}`).expect(200);
  await request(app).get(`/api/auth/password-reset/${token}`).expect(200);

  await request(app)
    .post(`/api/auth/password-reset/${token}`)
    .send({ password: newPassword })
    .expect(200);
  await request(app).get(`/api/auth/password-reset/${token}`).expect(400);
  await request(app)
    .post(`/api/auth/password-reset/${token}`)
    .send({ password: 'outra-senha' })
    .expect(400);

  await request(app).post('/api/auth/login').send({ email, password: oldPassword }).expect(401);
  await request(app).post('/api/auth/login').send({ email, password: newPassword }).expect(200);

  const expiredToken = crypto.randomBytes(32).toString('base64url');
  await database.createPasswordResetToken({
    id: crypto.randomUUID(),
    userId: registration.body.user.id,
    tokenHash: crypto.createHash('sha256').update(expiredToken).digest('hex'),
    expiresAt: new Date(Date.now() - 60_000).toISOString()
  });
  await request(app).get(`/api/auth/password-reset/${expiredToken}`).expect(400);
});

test('link de colaboração dá acesso ao mesmo projeto para outra conta', async () => {
  const owner = request.agent(app);
  const collaborator = request.agent(app);
  const outsider = request.agent(app);

  await owner
    .post('/api/auth/register')
    .send({ name: 'Diego Alves', email: 'diego@example.com', password: 'senha-segura' })
    .expect(201);

  const created = await owner.post('/api/projects').send({ title: 'Projeto em conjunto' }).expect(201);
  const projectId = created.body.project.id;
  const linkResponse = await owner.post(`/api/projects/${projectId}/collaboration-link`).expect(200);
  const collaborationPath = linkResponse.body.path;
  assert.match(collaborationPath, /^\/colaborar\/[a-f0-9]{48}$/);

  const visitor = await request(app).get(collaborationPath);
  assert.equal(visitor.status, 302);
  assert.equal(visitor.headers.location, `/login?next=${encodeURIComponent(collaborationPath)}`);

  await collaborator
    .post('/api/auth/register')
    .send({ name: 'Elisa Rocha', email: 'elisa@example.com', password: 'senha-segura' })
    .expect(201);

  const accepted = await collaborator.get(collaborationPath);
  assert.equal(accepted.status, 302);
  assert.equal(accepted.headers.location, `/p/${projectId}`);

  await collaborator.get(`/p/${projectId}`).expect(200);
  const sharedProject = await collaborator.get(`/api/projects/${projectId}`).expect(200);
  assert.equal(sharedProject.body.project.access, 'collaborator');

  await collaborator
    .put(`/api/projects/${projectId}`)
    .send({ html: '<h1>Editado em conjunto</h1>' })
    .expect(200);
  const ownerProject = await owner.get(`/api/projects/${projectId}`).expect(200);
  assert.equal(ownerProject.body.project.html, '<h1>Editado em conjunto</h1>');

  const collaboratorProjects = await collaborator.get('/api/projects').expect(200);
  assert.equal(collaboratorProjects.body.projects.some((project) => project.id === projectId), true);

  await outsider
    .post('/api/auth/register')
    .send({ name: 'Fábio Costa', email: 'fabio@example.com', password: 'senha-segura' })
    .expect(201);
  await outsider.get(`/api/projects/${projectId}`).expect(404);
  const blockedEditor = await outsider.get(`/p/${projectId}`);
  assert.equal(blockedEditor.status, 302);
  assert.equal(blockedEditor.headers.location, '/dashboard');
});
