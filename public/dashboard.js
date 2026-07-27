const projectsGrid = document.getElementById('projectsGrid');
const projectCount = document.getElementById('projectCount');
const projectFilter = document.getElementById('projectFilter');
const projectSearch = document.getElementById('projectSearch');
const sortProjects = document.getElementById('sortProjects');
const createModal = document.getElementById('createModal');
const createProjectForm = document.getElementById('createProjectForm');
const modalMessage = document.getElementById('modalMessage');
let projects = [];

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getQuery() {
  return `${projectFilter.value} ${projectSearch.value}`.trim().toLowerCase();
}

function formatDate(value) {
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value));
}

function previewSource(project) {
  return `<!doctype html><html><head><style>${project.css || ''}</style></head><body>${project.html || ''}</body></html>`;
}

function orderedProjects() {
  const query = getQuery();
  const sorted = [...projects].filter((project) => project.title.toLowerCase().includes(query));
  const sort = sortProjects.value;
  sorted.sort((first, second) => {
    if (sort === 'title') return first.title.localeCompare(second.title, 'pt-BR');
    const field = sort === 'created' ? 'createdAt' : 'updatedAt';
    return new Date(second[field]) - new Date(first[field]);
  });
  return sorted;
}

function renderProjects() {
  const visibleProjects = orderedProjects();
  projectCount.textContent = `${visibleProjects.length} ${visibleProjects.length === 1 ? 'projeto' : 'projetos'}`;

  if (!visibleProjects.length) {
    projectsGrid.innerHTML = `<section class="empty-state"><h2>${projects.length ? 'Nenhum projeto encontrado' : 'Seu espaço está pronto'}</h2><p>${projects.length ? 'Tente buscar por outro nome.' : 'Crie seu primeiro projeto e ele aparecerá aqui.'}</p><button class="new-project-button" type="button" data-create-project>Criar projeto</button></section>`;
    return;
  }

  projectsGrid.innerHTML = visibleProjects.map((project) => `
    <article class="project-card">
      <button class="project-open" type="button" data-open-project="${project.id}">
        <div class="project-preview"><iframe data-preview="${project.id}" sandbox="" title="Prévia de ${escapeHtml(project.title)}"></iframe></div>
        <div class="project-details"><div><h2 class="project-title">${escapeHtml(project.title)}</h2><p class="project-date">Atualizado em ${formatDate(project.updatedAt)}</p></div><span class="project-menu">•••</span></div>
      </button>
    </article>
  `).join('');

  visibleProjects.forEach((project) => {
    const preview = document.querySelector(`[data-preview="${project.id}"]`);
    if (preview) preview.srcdoc = previewSource(project);
  });
}

function openModal() {
  modalMessage.textContent = '';
  createProjectForm.reset();
  createModal.showModal();
  document.getElementById('projectTitle').focus();
}

async function loadDashboard() {
  const [userResponse, projectResponse] = await Promise.all([
    fetch('/api/auth/me'),
    fetch('/api/projects')
  ]);
  const userData = await userResponse.json();
  if (!userData.user || projectResponse.status === 401) {
    window.location.assign('/login');
    return;
  }
  const projectData = await projectResponse.json();
  projects = projectData.projects || [];

  document.getElementById('userName').textContent = userData.user.name;
  document.getElementById('userEmail').textContent = userData.user.email;
  const initial = userData.user.name.trim().charAt(0).toUpperCase() || 'U';
  document.getElementById('userInitial').textContent = initial;
  document.getElementById('headerInitial').textContent = initial;
  renderProjects();
}

document.getElementById('openCreateModal').addEventListener('click', openModal);
document.getElementById('newProjectButton').addEventListener('click', openModal);
document.getElementById('closeCreateModal').addEventListener('click', () => createModal.close());
document.getElementById('mobileMenu').addEventListener('click', () => document.body.classList.toggle('menu-open'));

[projectFilter, projectSearch, sortProjects].forEach((control) => control.addEventListener(control.tagName === 'SELECT' ? 'change' : 'input', renderProjects));

projectsGrid.addEventListener('click', (event) => {
  const createButton = event.target.closest('[data-create-project]');
  if (createButton) return openModal();
  const projectButton = event.target.closest('[data-open-project]');
  if (projectButton) window.location.assign(`/p/${projectButton.dataset.openProject}`);
});

createProjectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = createProjectForm.querySelector('button[type="submit"]');
  button.disabled = true;
  modalMessage.textContent = '';
  try {
    const response = await fetch('/api/projects', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: document.getElementById('projectTitle').value })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Não foi possível criar o projeto.');
    window.location.assign(`/p/${data.project.id}`);
  } catch (error) {
    modalMessage.textContent = error.message;
    button.disabled = false;
  }
});

document.getElementById('logoutButton').addEventListener('click', async () => {
  await fetch('/api/auth/logout', { method: 'POST' });
  window.location.assign('/login');
});

loadDashboard().catch(() => {
  projectsGrid.innerHTML = '<section class="empty-state"><h2>Não foi possível carregar seus projetos</h2><p>Atualize a página e tente novamente.</p></section>';
});
