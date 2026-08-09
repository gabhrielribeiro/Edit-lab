const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');

const dataFile = process.env.DATA_FILE || path.join(__dirname, 'data', 'store.json');
const schemaFile = path.join(__dirname, 'db', 'migrations', '001_initial.sql');
const databaseUrl = process.env.DATABASE_URL;
const pool = databaseUrl
  ? new Pool({
    connectionString: databaseUrl,
    ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : undefined
  })
  : null;

if (pool) {
  pool.query("SELECT NOW()")
    .then(() => console.log("✅ PostgreSQL conectado com sucesso!"))
    .catch(err => console.error("❌ Erro ao conectar:", err.message));
} else {
  console.log("⚠️ DATABASE_URL não encontrada. Usando store.json.");
}

let migrationPromise;
let jsonStore = readJsonStore();

function readJsonStore() {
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

function saveJsonStore() {
  fs.mkdirSync(path.dirname(dataFile), { recursive: true });
  fs.writeFileSync(dataFile, JSON.stringify(jsonStore, null, 2), 'utf8');
}

function isPostgresEnabled() {
  return Boolean(pool);
}

async function initializeDatabase() {
  if (!pool) return;
  if (!migrationPromise) {
    migrationPromise = fs.promises
      .readFile(schemaFile, 'utf8')
      .then((schema) => pool.query(schema));
  }
  return migrationPromise;
}

async function query(text, values) {
  await initializeDatabase();
  return pool.query(text, values);
}

function toIsoString(value) {
  return value instanceof Date ? value.toISOString() : value;
}

function mapUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    password: row.password_hash
  };
}

function mapProject(row) {
  if (!row) return null;
  return {
    id: row.id,
    ownerId: row.owner_id,
    title: row.title,
    html: row.html,
    css: row.css,
    js: row.js,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at)
  };
}

async function findUserById(id) {
  if (!pool) return jsonStore.users.find((user) => user.id === id) || null;
  const result = await query(
    'SELECT id, name, email, password_hash FROM users WHERE id = $1',
    [id]
  );
  return mapUser(result.rows[0]);
}

async function findUserByEmail(email) {
  if (!pool) return jsonStore.users.find((user) => user.email === email) || null;
  const result = await query(
    'SELECT id, name, email, password_hash FROM users WHERE email = $1',
    [email]
  );
  return mapUser(result.rows[0]);
}

async function createUser(user) {
  if (!pool) {
    jsonStore.users.push(user);
    saveJsonStore();
    return user;
  }

  const result = await query(
    `INSERT INTO users (id, name, email, password_hash)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, email, password_hash`,
    [user.id, user.name, user.email, user.password]
  );
  return mapUser(result.rows[0]);
}

async function listProjectsByOwner(ownerId) {
  if (!pool) {
    return jsonStore.projects
      .filter((project) => project.ownerId === ownerId)
      .sort((first, second) => new Date(second.updatedAt) - new Date(first.updatedAt));
  }

  const result = await query(
    `SELECT id, owner_id, title, html, css, js, created_at, updated_at
     FROM projects
     WHERE owner_id = $1
     ORDER BY updated_at DESC`,
    [ownerId]
  );
  return result.rows.map(mapProject);
}

async function findProjectByIdForOwner(projectId, ownerId) {
  if (!pool) {
    return jsonStore.projects.find((project) => project.id === projectId && project.ownerId === ownerId) || null;
  }

  const result = await query(
    `SELECT id, owner_id, title, html, css, js, created_at, updated_at
     FROM projects
     WHERE id = $1 AND owner_id = $2`,
    [projectId, ownerId]
  );
  return mapProject(result.rows[0]);
}

async function findProjectById(projectId) {
  if (!pool) {
    return jsonStore.projects.find((project) => project.id === projectId) || null;
  }

  const result = await query(
    `SELECT id, owner_id, title, html, css, js, created_at, updated_at
     FROM projects
     WHERE id = $1`,
    [projectId]
  );
  return mapProject(result.rows[0]);
}

async function createProject(project) {
  if (!pool) {
    jsonStore.projects.push(project);
    saveJsonStore();
    return project;
  }

  const result = await query(
    `INSERT INTO projects (id, owner_id, title, html, css, js, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, owner_id, title, html, css, js, created_at, updated_at`,
    [
      project.id,
      project.ownerId,
      project.title,
      project.html,
      project.css,
      project.js,
      project.createdAt,
      project.updatedAt
    ]
  );
  return mapProject(result.rows[0]);
}

async function updateProject(projectId, ownerId, changes) {
  if (!pool) {
    const project = await findProjectByIdForOwner(projectId, ownerId);
    if (!project) return null;
    Object.assign(project, changes, { updatedAt: new Date().toISOString() });
    saveJsonStore();
    return project;
  }

  const columns = { title: 'title', html: 'html', css: 'css', js: 'js' };
  const values = [projectId, ownerId];
  const assignments = [];

  for (const [key, column] of Object.entries(columns)) {
    if (changes[key] === undefined) continue;
    values.push(changes[key]);
    assignments.push(`${column} = $${values.length}`);
  }

  if (assignments.length === 0) return findProjectByIdForOwner(projectId, ownerId);
  assignments.push('updated_at = CURRENT_TIMESTAMP');

  const result = await query(
    `UPDATE projects
     SET ${assignments.join(', ')}
     WHERE id = $1 AND owner_id = $2
     RETURNING id, owner_id, title, html, css, js, created_at, updated_at`,
    values
  );
  return mapProject(result.rows[0]);
}

async function importJsonStore() {
  if (!pool) {
    throw new Error('DATABASE_URL não está definida.');
  }

  const sourceStore = readJsonStore();
  await initializeDatabase();

  for (const user of sourceStore.users) {
    await pool.query(
      `INSERT INTO users (id, name, email, password_hash)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name, email = EXCLUDED.email, password_hash = EXCLUDED.password_hash`,
      [user.id, user.name, user.email, user.password]
    );
  }

  for (const project of sourceStore.projects) {
    await pool.query(
      `INSERT INTO projects (id, owner_id, title, html, css, js, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE
       SET owner_id = EXCLUDED.owner_id,
           title = EXCLUDED.title,
           html = EXCLUDED.html,
           css = EXCLUDED.css,
           js = EXCLUDED.js,
           updated_at = EXCLUDED.updated_at`,
      [
        project.id,
        project.ownerId,
        project.title,
        project.html,
        project.css,
        project.js,
        project.createdAt,
        project.updatedAt
      ]
    );
  }

  return { users: sourceStore.users.length, projects: sourceStore.projects.length };
}

async function closeDatabase() {
  if (pool) await pool.end();
}

module.exports = {
  closeDatabase,
  createProject,
  createUser,
  findProjectById,
  findProjectByIdForOwner,
  findUserByEmail,
  findUserById,
  importJsonStore,
  initializeDatabase,
  isPostgresEnabled,
  listProjectsByOwner,
  updateProject
};
