const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const request = require('supertest');

const testDataFile = path.join(__dirname, 'data', 'test-store.json');
process.env.DATA_FILE = testDataFile;
fs.rmSync(testDataFile, { force: true });

const { app } = require('./server');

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
