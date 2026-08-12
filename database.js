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
      projects: Array.isArray(data.projects) ? data.projects : [],
      passwordResetTokens: Array.isArray(data.passwordResetTokens) ? data.passwordResetTokens : []
    };
  } catch {
    return { users: [], projects: [], passwordResetTokens: [] };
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

function mapPasswordResetToken(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    tokenHash: row.token_hash,
    expiresAt: toIsoString(row.expires_at),
    usedAt: toIsoString(row.used_at),
    createdAt: toIsoString(row.created_at)
  };
}

function mapProject(row) {
  if (!row) return null;
  return {
    id: row.id,
    ownerId: row.owner_id,
    shareToken: row.share_token,
    title: row.title,
    html: row.html,
    css: row.css,
    js: row.js,
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
    ...(row.access ? { access: row.access } : {})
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

function isUsablePasswordResetToken(token, now = Date.now()) {
  return !token.usedAt && new Date(token.expiresAt).getTime() > now;
}

async function createPasswordResetToken(token) {
  if (!pool) {
    const now = new Date().toISOString();
    jsonStore.passwordResetTokens.forEach((item) => {
      if (item.userId === token.userId && !item.usedAt) item.usedAt = now;
    });
    jsonStore.passwordResetTokens.push(token);
    saveJsonStore();
    return token;
  }

  await query(
    `UPDATE password_reset_tokens
     SET used_at = CURRENT_TIMESTAMP
     WHERE user_id = $1 AND used_at IS NULL`,
    [token.userId]
  );
  const result = await query(
    `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id, user_id, token_hash, expires_at, used_at, created_at`,
    [token.id, token.userId, token.tokenHash, token.expiresAt]
  );
  return mapPasswordResetToken(result.rows[0]);
}

async function findValidPasswordResetToken(tokenHash) {
  if (!pool) {
    return jsonStore.passwordResetTokens.find((token) => (
      token.tokenHash === tokenHash && isUsablePasswordResetToken(token)
    )) || null;
  }

  const result = await query(
    `SELECT id, user_id, token_hash, expires_at, used_at, created_at
     FROM password_reset_tokens
     WHERE token_hash = $1 AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
    [tokenHash]
  );
  return mapPasswordResetToken(result.rows[0]);
}

async function resetPasswordWithToken(tokenHash, passwordHash) {
  if (!pool) {
    const token = await findValidPasswordResetToken(tokenHash);
    if (!token) return null;

    const user = jsonStore.users.find((item) => item.id === token.userId);
    if (!user) return null;

    const now = new Date().toISOString();
    user.password = passwordHash;
    jsonStore.passwordResetTokens.forEach((item) => {
      if (item.userId === token.userId && !item.usedAt) item.usedAt = now;
    });
    saveJsonStore();
    return user;
  }

  await initializeDatabase();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tokenResult = await client.query(
      `UPDATE password_reset_tokens
       SET used_at = CURRENT_TIMESTAMP
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP
       RETURNING user_id`,
      [tokenHash]
    );
    const token = tokenResult.rows[0];
    if (!token) {
      await client.query('ROLLBACK');
      return null;
    }

    const userResult = await client.query(
      `UPDATE users
       SET password_hash = $2
       WHERE id = $1
       RETURNING id, name, email, password_hash`,
      [token.user_id, passwordHash]
    );
    if (!userResult.rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }

    await client.query(
      `UPDATE password_reset_tokens
       SET used_at = CURRENT_TIMESTAMP
       WHERE user_id = $1 AND used_at IS NULL`,
      [token.user_id]
    );
    await client.query('COMMIT');
    return mapUser(userResult.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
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

function projectAccess(project, userId) {
  return project.ownerId === userId
    ? 'owner'
    : Array.isArray(project.collaboratorIds) && project.collaboratorIds.includes(userId)
      ? 'collaborator'
      : null;
}

function projectForUser(project, userId) {
  const access = project && projectAccess(project, userId);
  return access ? { ...project, access } : null;
}

async function listProjectsForUser(userId) {
  if (!pool) {
    return jsonStore.projects
      .map((project) => projectForUser(project, userId))
      .filter(Boolean)
      .sort((first, second) => new Date(second.updatedAt) - new Date(first.updatedAt));
  }

  const result = await query(
    `SELECT p.id, p.owner_id, p.share_token, p.title, p.html, p.css, p.js, p.created_at, p.updated_at,
            CASE WHEN p.owner_id = $1 THEN 'owner' ELSE 'collaborator' END AS access
     FROM projects p
     LEFT JOIN project_collaborators c
       ON c.project_id = p.id AND c.user_id = $1
     WHERE p.owner_id = $1 OR c.user_id = $1
     ORDER BY p.updated_at DESC`,
    [userId]
  );
  return result.rows.map(mapProject);
}

async function findProjectByIdForOwner(projectId, ownerId) {
  if (!pool) {
    return jsonStore.projects.find((project) => project.id === projectId && project.ownerId === ownerId) || null;
  }

  const result = await query(
    `SELECT id, owner_id, share_token, title, html, css, js, created_at, updated_at
     FROM projects
     WHERE id = $1 AND owner_id = $2`,
    [projectId, ownerId]
  );
  return mapProject(result.rows[0]);
}

async function findProjectByIdForUser(projectId, userId) {
  if (!pool) {
    return projectForUser(jsonStore.projects.find((project) => project.id === projectId), userId);
  }

  const result = await query(
    `SELECT p.id, p.owner_id, p.share_token, p.title, p.html, p.css, p.js, p.created_at, p.updated_at,
            CASE WHEN p.owner_id = $2 THEN 'owner' ELSE 'collaborator' END AS access
     FROM projects p
     LEFT JOIN project_collaborators c
       ON c.project_id = p.id AND c.user_id = $2
     WHERE p.id = $1 AND (p.owner_id = $2 OR c.user_id = $2)`,
    [projectId, userId]
  );
  return mapProject(result.rows[0]);
}

async function findProjectById(projectId) {
  if (!pool) {
    return jsonStore.projects.find((project) => project.id === projectId) || null;
  }

  const result = await query(
    `SELECT id, owner_id, share_token, title, html, css, js, created_at, updated_at
     FROM projects
     WHERE id = $1`,
    [projectId]
  );
  return mapProject(result.rows[0]);
}

async function findProjectByShareToken(shareToken) {
  if (!pool) {
    return jsonStore.projects.find((project) => project.shareToken === shareToken) || null;
  }

  const result = await query(
    `SELECT id, owner_id, share_token, title, html, css, js, created_at, updated_at
     FROM projects
     WHERE share_token = $1`,
    [shareToken]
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
    `INSERT INTO projects (id, owner_id, share_token, title, html, css, js, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     RETURNING id, owner_id, share_token, title, html, css, js, created_at, updated_at`,
    [
      project.id,
      project.ownerId,
      project.shareToken || null,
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

async function ensureProjectShareToken(projectId, userId, shareToken) {
  if (!pool) {
    const project = jsonStore.projects.find((item) => item.id === projectId);
    if (!project || !projectAccess(project, userId)) return null;
    if (!project.shareToken) {
      project.shareToken = shareToken;
      saveJsonStore();
    }
    return project;
  }

  const result = await query(
    `UPDATE projects
     SET share_token = COALESCE(share_token, $3)
     WHERE id = $1 AND (
       owner_id = $2 OR EXISTS (
         SELECT 1 FROM project_collaborators
         WHERE project_id = $1 AND user_id = $2
       )
     )
     RETURNING id, owner_id, share_token, title, html, css, js, created_at, updated_at`,
    [projectId, userId, shareToken]
  );
  return mapProject(result.rows[0]);
}

async function addProjectCollaborator(projectId, userId) {
  if (!pool) {
    const project = jsonStore.projects.find((item) => item.id === projectId);
    if (!project) return null;
    if (project.ownerId !== userId) {
      project.collaboratorIds = Array.isArray(project.collaboratorIds) ? project.collaboratorIds : [];
      if (!project.collaboratorIds.includes(userId)) {
        project.collaboratorIds.push(userId);
        saveJsonStore();
      }
    }
    return projectForUser(project, userId);
  }

  await query(
    `INSERT INTO project_collaborators (project_id, user_id)
     SELECT id, $2 FROM projects WHERE id = $1 AND owner_id <> $2
     ON CONFLICT (project_id, user_id) DO NOTHING`,
    [projectId, userId]
  );
  return findProjectByIdForUser(projectId, userId);
}

async function updateProject(projectId, userId, changes) {
  if (!pool) {
    const project = jsonStore.projects.find((item) => item.id === projectId && projectAccess(item, userId));
    if (!project) return null;
    Object.assign(project, changes, { updatedAt: new Date().toISOString() });
    saveJsonStore();
    return projectForUser(project, userId);
  }

  const columns = { title: 'title', html: 'html', css: 'css', js: 'js' };
  const values = [projectId, userId];
  const assignments = [];

  for (const [key, column] of Object.entries(columns)) {
    if (changes[key] === undefined) continue;
    values.push(changes[key]);
    assignments.push(`${column} = $${values.length}`);
  }

  if (assignments.length === 0) return findProjectByIdForUser(projectId, userId);
  assignments.push('updated_at = CURRENT_TIMESTAMP');

  const result = await query(
    `UPDATE projects
     SET ${assignments.join(', ')}
     WHERE id = $1 AND (
       owner_id = $2 OR EXISTS (
         SELECT 1 FROM project_collaborators
         WHERE project_id = $1 AND user_id = $2
       )
     )
     RETURNING id, owner_id, share_token, title, html, css, js, created_at, updated_at`,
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
      `INSERT INTO projects (id, owner_id, share_token, title, html, css, js, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE
       SET owner_id = EXCLUDED.owner_id,
           share_token = COALESCE(projects.share_token, EXCLUDED.share_token),
           title = EXCLUDED.title,
           html = EXCLUDED.html,
           css = EXCLUDED.css,
           js = EXCLUDED.js,
           updated_at = EXCLUDED.updated_at`,
      [
        project.id,
        project.ownerId,
        project.shareToken || null,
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
  addProjectCollaborator,
  closeDatabase,
  createProject,
  createPasswordResetToken,
  createUser,
  findProjectById,
  findProjectByIdForOwner,
  findProjectByIdForUser,
  findProjectByShareToken,
  findValidPasswordResetToken,
  findUserByEmail,
  findUserById,
  importJsonStore,
  initializeDatabase,
  isPostgresEnabled,
  listProjectsByOwner,
  listProjectsForUser,
  resetPasswordWithToken,
  ensureProjectShareToken,
  updateProject
};
