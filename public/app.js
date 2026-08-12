const params = new URLSearchParams(window.location.search);
const projectMatch = window.location.pathname.match(/^\/(p|remix)\/([^/]+)$/);
const isRemixProject = projectMatch?.[1] === 'remix';
const projectId = projectMatch ? projectMatch[2] : params.get('project');
const roomId = projectId ? `project-${projectId}` : (params.get('room') || Math.random().toString(36).slice(2, 8));
let memberName = params.get('name') || `Visitante-${Math.floor(Math.random() * 900 + 100)}`;

const socket = io();
const htmlEditor = document.getElementById('htmlEditor');
const cssEditor = document.getElementById('cssEditor');
const jsEditor = document.getElementById('jsEditor');
const previewFrame = document.getElementById('previewFrame');
const usersList = document.getElementById('usersList');
const statusBox = document.getElementById('statusBox');
const copyLinkBtn = document.getElementById('copyLinkBtn');
const copyCollaborationLinkBtn = document.getElementById('copyCollaborationLinkBtn');
const shareMenuBtn = document.getElementById('shareMenuBtn');
const shareMenu = document.getElementById('shareMenu');
const viewProjectBtn = document.getElementById('viewProjectBtn');
const duplicateProjectBtn = document.getElementById('duplicateProjectBtn');
const downloadBtn = document.getElementById('downloadBtn');
const saveProjectBtn = document.getElementById('saveProjectBtn');
const projectTitleInput = document.getElementById('projectTitleInput');
const projectDescription = document.getElementById('projectDescription');
const saveStatus = document.getElementById('saveStatus');

let isApplyingRemote = false;
let projectLoaded = !projectId;
let projectSaveInProgress = false;
let projectHasUnsavedChanges = false;
let projectEditRevision = 0;
let currentUserLoaded = false;

const syntaxEditors = [htmlEditor, cssEditor, jsEditor]
  .map((editor) => {
    const container = editor.closest('.code-editor');
    return {
      editor,
      language: container?.dataset.language,
      code: container?.querySelector('.syntax-highlight code')
    };
  })
  .filter(({ code }) => code);

const javascriptKeywords = new Set([
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
  'default', 'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'from',
  'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'of', 'return',
  'static', 'switch', 'throw', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield'
]);

const javascriptVariables = new Set([
  'Array', 'Boolean', 'Date', 'Error', 'JSON', 'Math', 'Number', 'Object', 'Promise',
  'RegExp', 'String', 'console', 'document', 'event', 'fetch', 'setTimeout', 'window'
]);

const cssKeywords = new Set([
  'absolute', 'auto', 'block', 'border-box', 'center', 'column', 'fixed', 'flex', 'grid',
  'hidden', 'inherit', 'inline', 'none', 'relative', 'repeat', 'rgba', 'solid', 'transparent'
]);

function escapeHtml(value) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function token(type, value) {
  return `<span class="token-${type}">${escapeHtml(value)}</span>`;
}

function highlightHtmlTag(value) {
  const tagMatch = value.match(/^(<\/?)([A-Za-z][\w:-]*)([\s\S]*?)(\/?>)$/);
  if (!tagMatch) return token('doctype', value);

  const [, opening, name, attributes, closing] = tagMatch;
  const attributePattern = /([^\s=/>]+)(\s*=\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s>]+)/g;
  let result = escapeHtml(opening) + token('tag', name);
  let position = 0;
  let match;

  while ((match = attributePattern.exec(attributes))) {
    result += escapeHtml(attributes.slice(position, match.index));
    result += token('attribute', match[1]);
    result += escapeHtml(match[2]);
    result += token('string', match[3]);
    position = match.index + match[0].length;
  }

  return result + escapeHtml(attributes.slice(position)) + escapeHtml(closing);
}

function highlightHtml(value) {
  const pattern = /<!--[\s\S]*?-->|<!DOCTYPE[\s\S]*?>|<\/?[A-Za-z][\s\S]*?>/gi;
  let result = '';
  let position = 0;
  let match;

  while ((match = pattern.exec(value))) {
    result += escapeHtml(value.slice(position, match.index));
    result += match[0].startsWith('<!--') ? token('comment', match[0]) : highlightHtmlTag(match[0]);
    position = match.index + match[0].length;
  }

  return result + escapeHtml(value.slice(position));
}

function highlightCss(value) {
  const pattern = /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#[\da-fA-F]{3,8}\b|@[\w-]+|\b\d*\.?\d+(?:%|[a-z]+)?\b|[A-Za-z_-][\w-]*/g;
  let result = '';
  let position = 0;
  let match;

  while ((match = pattern.exec(value))) {
    const current = match[0];
    const after = value.slice(pattern.lastIndex);
    let type = '';

    if (current.startsWith('/*')) type = 'comment';
    else if (current.startsWith('"') || current.startsWith("'")) type = 'string';
    else if (current.startsWith('#') || /^\d/.test(current)) type = 'number';
    else if (current.startsWith('@') || cssKeywords.has(current)) type = 'keyword';
    else if (/^\s*:/.test(after)) type = 'property';

    result += escapeHtml(value.slice(position, match.index));
    result += type ? token(type, current) : escapeHtml(current);
    position = pattern.lastIndex;
  }

  return result + escapeHtml(value.slice(position));
}

function highlightJavaScript(value) {
  const pattern = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$]*/g;
  let result = '';
  let position = 0;
  let match;

  while ((match = pattern.exec(value))) {
    const current = match[0];
    const after = value.slice(pattern.lastIndex);
    let type = '';

    if (current.startsWith('//') || current.startsWith('/*')) type = 'comment';
    else if (current.startsWith('"') || current.startsWith("'") || current.startsWith('`')) type = 'string';
    else if (/^\d/.test(current)) type = 'number';
    else if (javascriptKeywords.has(current) || current === 'true' || current === 'false' || current === 'null' || current === 'undefined') type = 'keyword';
    else if (javascriptVariables.has(current)) type = 'variable';
    else if (/^\s*\(/.test(after)) type = 'function';

    result += escapeHtml(value.slice(position, match.index));
    result += type ? token(type, current) : escapeHtml(current);
    position = pattern.lastIndex;
  }

  return result + escapeHtml(value.slice(position));
}

function updateSyntaxHighlight(editor) {
  const syntaxEditor = syntaxEditors.find((item) => item.editor === editor);
  if (!syntaxEditor) return;

  const { language, code } = syntaxEditor;
  const value = editor.value;
  const highlighted = language === 'html'
    ? highlightHtml(value)
    : language === 'css'
      ? highlightCss(value)
      : highlightJavaScript(value);

  code.innerHTML = highlighted || ' ';
}

function updateAllSyntaxHighlights() {
  syntaxEditors.forEach(({ editor }) => updateSyntaxHighlight(editor));
}

syntaxEditors.forEach(({ editor, code }) => {
  editor.addEventListener('scroll', () => {
    code.parentElement.scrollTop = editor.scrollTop;
    code.parentElement.scrollLeft = editor.scrollLeft;
  });
});

function updatePreview() {
  const html = htmlEditor.value;
  const css = cssEditor.value;
  const js = jsEditor.value.replace(/<\/script>/gi, '<\\/script>');

  const source = `
    <!DOCTYPE html>
    <html>
      <head>
        <style>${css}</style>
      </head>
      <body>
        ${html}
        <script>${js}</script>
      </body>
    </html>
  `;

  previewFrame.srcdoc = source;
}

function setSaveStatus(message, state = '') {
  if (!saveStatus) return;
  saveStatus.textContent = message;
  saveStatus.className = `save-state ${state}`.trim();
}

function updateSaveButton() {
  if (!saveProjectBtn) return;
  saveProjectBtn.disabled = !projectId || !projectLoaded || projectSaveInProgress;
}

function markProjectUnsaved() {
  if (!projectId || !projectLoaded || isApplyingRemote) return;
  projectHasUnsavedChanges = true;
  projectEditRevision += 1;
  setSaveStatus('Alterações não salvas', 'pending');
}

async function saveProject() {
  if (!projectId || !projectLoaded || projectSaveInProgress) return;
  if (!projectHasUnsavedChanges) {
    setSaveStatus('Salvo');
    return;
  }

  const saveRevision = projectEditRevision;
  const projectData = {
    title: projectTitleInput.value.trim() || 'Untitled',
    html: htmlEditor.value,
    css: cssEditor.value,
    js: jsEditor.value
  };

  projectSaveInProgress = true;
  updateSaveButton();
  setSaveStatus('Salvando...', 'saving');
  try {
    const response = await fetch(`/api/projects/${projectId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(projectData)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Não foi possível salvar.');

    if (projectEditRevision === saveRevision) {
      projectHasUnsavedChanges = false;
      projectTitleInput.value = data.project.title;
      projectDescription.textContent = `Projeto salvo • ${data.project.title}`;
      document.title = `${data.project.title} — Edito Cab`;
      setSaveStatus('Salvo');
    } else {
      setSaveStatus('Alterações não salvas', 'pending');
    }
  } catch (error) {
    setSaveStatus('Erro ao salvar', 'error');
  } finally {
    projectSaveInProgress = false;
    updateSaveButton();
  }
}

function emitCode() {
  socket.emit('code-update', {
    roomId,
    html: htmlEditor.value,
    css: cssEditor.value,
    js: jsEditor.value
  });
  markProjectUnsaved();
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
  updateAllSyntaxHighlights();
  setTimeout(() => {
    isApplyingRemote = false;
    updatePreview();
  }, 0);
}

function focusEditorWithoutScrolling(editor) {
  try {
    editor.focus({ preventScroll: true });
  } catch {
    editor.focus();
  }
}

function expandHtmlTagSnippet(editor) {
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const value = editor.value;
  const before = value.slice(0, start);
  const after = value.slice(end);
  const tagMatch = before.match(/([a-zA-Z0-9:-]+)$/);
  if (!tagMatch) return false;

  const tag = tagMatch[1];
  const tagName = tag.toLowerCase();
  const tagStart = start - tag.length;
  let snippet = '';
  let cursorPosition = 0;

  if (tagName === 'html') {
    snippet = `<!DOCTYPE html>\n<html lang="pt-BR">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title></title>\n  </head>\n  <body>\n    {{CURSOR}}\n  </body>\n</html>`;
    cursorPosition = snippet.indexOf('{{CURSOR}}');
    if (cursorPosition === -1) return false;
    snippet = snippet.replace('{{CURSOR}}', '');
  } else if (tagName === 'img') {
    snippet = '<img src="" alt="">';
    cursorPosition = snippet.indexOf('""') + 1;
  } else if (tagName === 'a') {
    snippet = '<a href=""></a>';
    cursorPosition = snippet.indexOf('""') + 1;
  } else if (tagName === 'br' || tagName === 'hr') {
    snippet = `<${tagName} />`;
    cursorPosition = snippet.length;
  } else {
    snippet = `<${tag}></${tag}>`;
    cursorPosition = `<${tag}>`.length;
  }

  editor.value = before.slice(0, tagStart) + snippet + after;
  const cursorIndex = tagStart + cursorPosition;
  editor.selectionStart = editor.selectionEnd = cursorIndex;
  focusEditorWithoutScrolling(editor);

  return true;
}

const htmlVoidElements = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta',
  'param', 'source', 'track', 'wbr'
]);

function insertIndentedNewline(editor) {
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const value = editor.value;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const lineEnd = value.indexOf('\n', end);
  const currentLineBeforeCursor = value.slice(lineStart, start);
  const currentLineAfterCursor = value.slice(end, lineEnd === -1 ? value.length : lineEnd);
  const indentation = (currentLineBeforeCursor.match(/^[\t ]*/) || [''])[0];
  const indentationUnit = indentation.includes('\t') ? '\t' : '  ';
  let nextIndentation = indentation;

  if (editor === cssEditor && start === end && currentLineBeforeCursor.trim().endsWith('{')) {
    const innerIndentation = indentation + indentationUnit;

    if (currentLineAfterCursor.trim() === '}') {
      editor.value = `${value.slice(0, start)}\n${innerIndentation}\n${indentation}${value.slice(end)}`;
      const cursorPosition = start + 1 + innerIndentation.length;
      editor.selectionStart = editor.selectionEnd = cursorPosition;
      return;
    }

    nextIndentation = innerIndentation;
  }

  if (editor === htmlEditor && start === end) {
    const openingTag = currentLineBeforeCursor.trim().match(/<([A-Za-z][\w:-]*)(?:\s[^>]*)?>$/);
    const closingTag = currentLineAfterCursor.trim().match(/^<\/([A-Za-z][\w:-]*)\s*>$/);

    if (openingTag && closingTag && openingTag[1].toLowerCase() === closingTag[1].toLowerCase()) {
      const innerIndentation = indentation + indentationUnit;
      editor.value = `${value.slice(0, start)}\n${innerIndentation}\n${indentation}${value.slice(end)}`;
      const cursorPosition = start + 1 + innerIndentation.length;
      editor.selectionStart = editor.selectionEnd = cursorPosition;
      return;
    }

    if (openingTag && !htmlVoidElements.has(openingTag[1].toLowerCase())) {
      nextIndentation += indentationUnit;
    }
  }

  editor.value = `${value.slice(0, start)}\n${nextIndentation}${value.slice(end)}`;
  const cursorPosition = start + 1 + nextIndentation.length;
  editor.selectionStart = editor.selectionEnd = cursorPosition;
}

function joinRoom() {
  if (!projectId) {
    const url = `${window.location.origin}${window.location.pathname}?room=${roomId}&name=${encodeURIComponent(memberName)}`;
    window.history.replaceState({}, '', url);
  }
  statusBox.textContent = projectId ? 'Projeto conectado e salvo na sua conta' : `Conectado como ${memberName} na sala ${roomId}`;
  socket.emit('join-room', { roomId, name: memberName });
}

function insertHtmlSnippet(editor, type) {
  const value = editor.value;
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const selection = value.slice(start, end);
  let snippet = '';
  let cursorStart = start;
  let cursorEnd = start;

  if (type === 'html') {
    snippet = `<!DOCTYPE html>\n<html lang="pt-BR">\n  <head>\n    <meta charset="UTF-8" />\n    <meta name="viewport" content="width=device-width, initial-scale=1.0" />\n    <title></title>\n  </head>\n  <body>\n    \n  </body>\n</html>`;
    cursorStart = value.slice(0, start).length + snippet.indexOf('\n    ') + 5;
    cursorEnd = cursorStart;
  } else if (type === 'img') {
    snippet = `<img src="" alt="" width="">`;
    cursorStart = value.slice(0, start).length + snippet.indexOf('""') + 1;
    cursorEnd = cursorStart;
  } else if (type === 'a') {
    snippet = `<a href="" target="">${selection || ''}</a>`;
    if (!selection) {
      cursorStart = value.slice(0, start).length + snippet.indexOf('""') + 1;
      cursorEnd = cursorStart;
    } else {
      cursorStart = value.slice(0, start).length + `<a href="" target="">`.length;
      cursorEnd = cursorStart + selection.length;
    }
  } else if (type === 'br') {
    snippet = `<br />`;
    cursorStart = value.slice(0, start).length + snippet.length;
    cursorEnd = cursorStart;
  } else if (type === 'hr') {
    snippet = `<hr />`;
    cursorStart = value.slice(0, start).length + snippet.length;
    cursorEnd = cursorStart;
  } else if (type === 'form') {
    snippet = `<form action="" method="post">\n  \n</form>`;
    cursorStart = value.slice(0, start).length + snippet.indexOf('\n  ') + 3;
    cursorEnd = cursorStart;
  } else if (type === 'label') {
    snippet = `<label for="">Texto</label>`;
    cursorStart = value.slice(0, start).length + snippet.indexOf('""') + 1;
    cursorEnd = cursorStart;
  } else if (type === 'input') {
    snippet = `<input type="text" id="" name="" />`;
    cursorStart = value.slice(0, start).length + snippet.indexOf('id=""') + 4;
    cursorEnd = cursorStart;
  } else if (type === 'textarea') {
    snippet = `<textarea id="" name="" rows="4"></textarea>`;
    cursorStart = value.slice(0, start).length + snippet.indexOf('id=""') + 4;
    cursorEnd = cursorStart;
  } else if (type === 'select') {
    snippet = `<select id="" name="">\n  <option value="">Selecione</option>\n</select>`;
    cursorStart = value.slice(0, start).length + snippet.indexOf('id=""') + 4;
    cursorEnd = cursorStart;
  } else if (type === 'option') {
    snippet = `<option value="">Opção</option>`;
    cursorStart = value.slice(0, start).length + snippet.indexOf('""') + 1;
    cursorEnd = cursorStart;
  } else if (type === 'button') {
    snippet = `<button type="submit">Enviar</button>`;
    cursorStart = value.slice(0, start).length + snippet.indexOf('Enviar');
    cursorEnd = cursorStart + 'Enviar'.length;
  } else {
    snippet = `<${type}>${selection || ''}</${type}>`;
    if (!selection) {
      cursorStart = value.slice(0, start).length + `<${type}>`.length;
      cursorEnd = cursorStart;
    } else {
      cursorStart = value.slice(0, start).length + `<${type}>`.length;
      cursorEnd = cursorStart + selection.length;
    }
  }

  editor.value = value.slice(0, start) + snippet + value.slice(end);
  focusEditorWithoutScrolling(editor);
  editor.selectionStart = cursorStart;
  editor.selectionEnd = cursorEnd;
}

function insertCssSnippet(editor, type) {
  const value = editor.value;
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const selection = value.slice(start, end).trim();
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const currentLine = value.slice(lineStart, start);
  const indentation = (currentLine.match(/^[\t ]*/) || [''])[0];
  const prefix = currentLine.trim() ? `\n${indentation}` : '';
  const properties = {
    'background-color': 'background-color: #ffffff;',
    color: 'color: #ffffff;',
    opacity: 'opacity: 1;',
    'font-family': 'font-family: Arial, sans-serif;',
    display: 'display: flex;',
    'justify-content': 'justify-content: center;',
    'align-items': 'align-items: center;',
    'flex-direction': 'flex-direction: column;',
    gap: 'gap: 1rem;',
    margin: 'margin: 0;',
    padding: 'padding: 1rem;',
    width: 'width: 100%;',
    height: 'height: 100%;',
    'max-width': 'max-width: 1200px;',
    'font-size': 'font-size: 1rem;',
    'font-weight': 'font-weight: 700;',
    'text-align': 'text-align: center;',
    'line-height': 'line-height: 1.5;',
    position: 'position: relative;',
    top: 'top: 0;',
    left: 'left: 0;',
    right: 'right: 0;',
    bottom: 'bottom: 0;',
    'z-index': 'z-index: 1;',
    border: 'border: 1px solid #cbd5e1;',
    'border-radius': 'border-radius: .5rem;',
    'box-shadow': 'box-shadow: 0 8px 24px rgba(15, 23, 42, .16);',
    transition: 'transition: all .2s ease;',
    cursor: 'cursor: pointer;'
  };
  const selectorTemplates = {
    element: { prefix: '', name: 'elemento', suffix: '' },
    class: { prefix: '.', name: 'classe', suffix: '' },
    id: { prefix: '#', name: 'id', suffix: '' },
    universal: { prefix: '', name: '*', suffix: '', selectName: false },
    hover: { prefix: '', name: 'elemento', suffix: ':hover' }
  };
  let snippet = '';
  let cursorStart = start;
  let cursorEnd = start;

  if (selectorTemplates[type]) {
    const template = selectorTemplates[type];
    const selectorName = selection || template.name;
    const selector = `${template.prefix}${selectorName}${template.suffix}`;
    const innerIndentation = indentation + '  ';
    snippet = `${prefix}${selector} {\n${innerIndentation}\n${indentation}}`;

    if (!selection && template.selectName !== false) {
      cursorStart = start + prefix.length + template.prefix.length;
      cursorEnd = cursorStart + template.name.length;
    } else {
      cursorStart = start + prefix.length + selector.length + 3 + innerIndentation.length;
      cursorEnd = cursorStart;
    }
  } else {
    const property = properties[type];
    if (!property) return;
    const formattedProperty = property.replace('\n', `\n${indentation}`);
    snippet = `${prefix}${formattedProperty}\n${indentation}`;
    cursorStart = start + snippet.length;
    cursorEnd = cursorStart;
  }

  editor.value = value.slice(0, start) + snippet + value.slice(end);
  focusEditorWithoutScrolling(editor);
  editor.selectionStart = cursorStart;
  editor.selectionEnd = cursorEnd;
}

function insertJavaScriptSnippet(editor, type) {
  const value = editor.value;
  const start = editor.selectionStart;
  const end = editor.selectionEnd;
  const lineStart = value.lastIndexOf('\n', start - 1) + 1;
  const currentLine = value.slice(lineStart, start);
  const indentation = (currentLine.match(/^[\t ]*/) || [''])[0];
  const prefix = currentLine.trim() ? `\n${indentation}` : '';
  const cursorMarker = '{{CURSOR}}';
  const snippets = {
    const: 'const nome = valor;',
    let: 'let nome = valor;',
    var: 'var nome = valor;',
    function: `function nome() {\n  ${cursorMarker}\n}`,
    'arrow-function': `const nome = () => {\n  ${cursorMarker}\n};`,
    return: 'return valor;',
    if: `if (condicao) {\n  ${cursorMarker}\n} else {\n  \n}`,
    switch: `switch (valor) {\n  case 'caso':\n    break;\n  default:\n    break;\n}`,
    for: `for (let i = 0; i < itens.length; i += 1) {\n  ${cursorMarker}\n}`,
    while: `while (condicao) {\n  ${cursorMarker}\n}`,
    'for-each': `itens.forEach((item) => {\n  ${cursorMarker}\n});`,
    'query-selector': "const elemento = document.querySelector('.elemento');",
    'event-listener': `elemento.addEventListener('click', () => {\n  ${cursorMarker}\n});`,
    'class-toggle': "elemento.classList.toggle('ativo');",
    'arithmetic': `// Exemplos: +, -, *, /, %
let resultado = 10 + 5;`,

'assignment': `// Exemplos: =, +=, -=, *=, /=
let numero = 10;
numero += 5;`,

'comparison': `// Exemplos: ===, !==, >, <, >=, <=
let resultado = 10 > 5;`,

'logical': `// Exemplos: &&, ||, !
let resultado = true && false;`,

'ternary': `// Exemplo: condição ? valor1 : valor2
let resultado = idade >= 18 ? "Maior" : "Menor";`,
    'body-style': `// Exemplos: color, backgroundColor, fontSize, display
document.body.style.color = "black";`,
    push: 'itens.push(valor);',
    map: `const resultado = itens.map((item) => {\n  return item;\n});`,
    filter: `const resultado = itens.filter((item) => {\n  return condicao;\n});`,
    object: `const pessoa = {\n  nome: 'Nome',\n  idade: 0\n};`,
    destructuring: 'const { nome } = pessoa;',
    'json-stringify': 'const texto = JSON.stringify(dados);',
    'async-await': `async function carregarDados() {\n  const resposta = await fetch('URL');\n  return resposta.json();\n}`,
    fetch: `fetch('URL')\n  .then((resposta) => resposta.json())\n  .then((dados) => {\n    ${cursorMarker}\n  });`,
    'try-catch': `try {\n  ${cursorMarker}\n} catch (erro) {\n  console.error(erro);\n}`,
    'console-log': 'console.log(valor);',
    'console-error': 'console.error(erro);',
    alert: "alert('Mensagem');"
  };
  const template = snippets[type];
  if (!template) return;

  const formattedTemplate = template.replace(/\n/g, `\n${indentation}`);
  let snippet = `${prefix}${formattedTemplate}\n${indentation}`;
  let cursorPosition = snippet.indexOf(cursorMarker);

  if (cursorPosition !== -1) {
    snippet = snippet.replace(cursorMarker, '');
  } else {
    cursorPosition = snippet.length - indentation.length;
  }

  editor.value = value.slice(0, start) + snippet + value.slice(end);
  focusEditorWithoutScrolling(editor);
  editor.selectionStart = editor.selectionEnd = start + cursorPosition;
}

function buildDownloadHtml() {
  const html = htmlEditor.value;
  const css = cssEditor.value;
  const js = jsEditor.value;
  const safeJs = js.replace(/<\/script>/gi, '<\\/script>');
  const trimmedHtml = html.trim();
  const hasFullStructure = /<!doctype html>/i.test(trimmedHtml) || /<html[\s>]/i.test(trimmedHtml);
  const hasStyleTag = /<style[\s>]/i.test(trimmedHtml);
  const hasCssLinkTag = /<link[^>]+rel=["']stylesheet["'][^>]*>/i.test(trimmedHtml);
  const hasScriptTag = /<script[\s>]/i.test(trimmedHtml);

  if (hasFullStructure) {
    let output = html;

    if (css && !hasStyleTag && !hasCssLinkTag) {
      if (/<\/head>/i.test(output)) {
        output = output.replace(/<\/head>/i, `<style>${css}</style>\n</head>`);
      } else {
        output += `\n<style>${css}</style>`;
      }
    }

    if (js && !hasScriptTag) {
      if (/<\/body>/i.test(output)) {
        output = output.replace(/<\/body>/i, `<script>${safeJs}<\/script>\n</body>`);
      } else {
        output += `\n<script>${safeJs}<\/script>`;
      }
    }

    return output;
  }

  let output = html;
  if (css && !hasStyleTag && !hasCssLinkTag) {
    output += `\n<style>${css}</style>`;
  }
  if (js && !hasScriptTag) {
    output += `\n<script>${safeJs}<\/script>`;
  }

  return output;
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

saveProjectBtn?.addEventListener('click', saveProject);
updateSaveButton();

function setShareMenuOpen(isOpen) {
  if (!shareMenuBtn || !shareMenu) return;
  shareMenu.classList.toggle('open', isOpen);
  shareMenu.setAttribute('aria-hidden', String(!isOpen));
  shareMenuBtn.setAttribute('aria-expanded', String(isOpen));
}

function getPublishedProjectUrl() {
  return projectId
    ? `${window.location.origin}/pagina/${encodeURIComponent(projectId)}`
    : null;
}

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const input = document.createElement('textarea');
  input.value = text;
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.appendChild(input);
  input.select();
  const copied = document.execCommand('copy');
  input.remove();
  if (!copied) throw new Error('Não foi possível copiar o link.');
}

shareMenuBtn?.addEventListener('click', () => {
  setShareMenuOpen(!shareMenu.classList.contains('open'));
});

copyCollaborationLinkBtn?.addEventListener('click', async () => {
  if (!projectId) {
    statusBox.textContent = 'Salve o projeto para criar um link de colaboração.';
    setShareMenuOpen(false);
    return;
  }

  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/collaboration-link`, {
      method: 'POST'
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Não foi possível criar o link de colaboração.');

    await copyText(`${window.location.origin}${data.path}`);
    statusBox.textContent = 'Link de colaboração copiado! A outra pessoa poderá entrar e editar este projeto.';
  } catch (error) {
    statusBox.textContent = error.message;
  } finally {
    setShareMenuOpen(false);
  }
});

copyLinkBtn?.addEventListener('click', async () => {
  const pageUrl = getPublishedProjectUrl();
  const link = pageUrl || `${window.location.origin}${window.location.pathname}?room=${roomId}&name=${encodeURIComponent(name)}`;

  try {
    await copyText(link);
    statusBox.textContent = pageUrl ? 'Link da página copiado!' : 'Link da sala copiado!';
  } catch {
    statusBox.textContent = 'Não foi possível copiar o link.';
  } finally {
    setShareMenuOpen(false);
  }
});

viewProjectBtn?.addEventListener('click', () => {
  const pageUrl = getPublishedProjectUrl();
  if (!pageUrl) {
    statusBox.textContent = 'Salve o projeto para criar uma página com link próprio.';
    setShareMenuOpen(false);
    return;
  }
  if (projectHasUnsavedChanges) {
    statusBox.textContent = 'Salve as alterações antes de abrir a página atualizada.';
    setShareMenuOpen(false);
    return;
  }

  window.open(pageUrl, '_blank', 'noopener');
  setShareMenuOpen(false);
});

async function duplicateProject() {
  if (!projectId || projectSaveInProgress) return;
  if (!isRemixProject && projectHasUnsavedChanges) {
    statusBox.textContent = 'Salve as alterações antes de criar uma cópia.';
    setShareMenuOpen(false);
    return;
  }

  duplicateProjectBtn && (duplicateProjectBtn.disabled = true);
  setSaveStatus('Criando cópia...', 'saving');
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/copy`, {
      method: 'POST'
    });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401) {
        window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
        return;
      }
      throw new Error(data.error || 'Não foi possível criar a cópia.');
    }

    window.location.assign(`/p/${data.project.id}`);
  } catch (error) {
    setSaveStatus('Erro ao criar cópia', 'error');
    statusBox.textContent = error.message;
    duplicateProjectBtn && (duplicateProjectBtn.disabled = false);
  } finally {
    setShareMenuOpen(false);
  }
}

duplicateProjectBtn?.addEventListener('click', duplicateProject);

document.addEventListener('click', (event) => {
  if (event.target.closest('.share-menu-group')) return;
  setShareMenuOpen(false);
});

const snippetMenuBtn = document.getElementById('snippetMenuBtn');
const htmlSnippetToolbar = document.getElementById('htmlSnippetToolbar');
const htmlSnippetToggle = htmlSnippetToolbar?.closest('.editor-panel')?.querySelector('.collapse-btn');

function setSnippetToolbarOpen(isOpen) {
  if (!snippetMenuBtn || !htmlSnippetToolbar) return;
  htmlSnippetToolbar.classList.toggle('is-open', isOpen);
  snippetMenuBtn.setAttribute('aria-expanded', String(isOpen));
  htmlSnippetToggle?.setAttribute('aria-expanded', String(isOpen));
  if (!isOpen) closeHtmlCommandMenus();
}

snippetMenuBtn?.addEventListener('click', () => {
  setSnippetToolbarOpen(!htmlSnippetToolbar.classList.contains('is-open'));
});

const cssSnippetMenuBtn = document.getElementById('cssSnippetMenuBtn');
const cssSnippetToolbar = document.getElementById('cssSnippetToolbar');
const cssSnippetToggle = cssSnippetToolbar?.closest('.editor-panel')?.querySelector('.collapse-btn');

function setCssSnippetToolbarOpen(isOpen) {
  if (!cssSnippetMenuBtn || !cssSnippetToolbar) return;
  cssSnippetToolbar.classList.toggle('is-open', isOpen);
  cssSnippetMenuBtn.setAttribute('aria-expanded', String(isOpen));
  cssSnippetToggle?.setAttribute('aria-expanded', String(isOpen));
  if (!isOpen) closeCssCommandMenus();
}

function closeCssCommandMenus(exceptMenu) {
  document.querySelectorAll('.css-command-menu.open').forEach((menu) => {
    if (menu === exceptMenu) return;
    menu.classList.remove('open');
    menu.setAttribute('aria-hidden', 'true');
    menu.closest('.css-command-group')?.classList.remove('open');
    document.querySelector(`[data-css-menu-trigger="${menu.dataset.cssMenu}"]`)?.setAttribute('aria-expanded', 'false');
  });
}

cssSnippetMenuBtn?.addEventListener('click', () => {
  setCssSnippetToolbarOpen(!cssSnippetToolbar.classList.contains('is-open'));
});

const jsSnippetMenuBtn = document.getElementById('jsSnippetMenuBtn');
const jsSnippetToolbar = document.getElementById('jsSnippetToolbar');
const jsSnippetToggle = jsSnippetToolbar?.closest('.editor-panel')?.querySelector('.collapse-btn');

function setJsSnippetToolbarOpen(isOpen) {
  if (!jsSnippetMenuBtn || !jsSnippetToolbar) return;
  jsSnippetToolbar.classList.toggle('is-open', isOpen);
  jsSnippetMenuBtn.setAttribute('aria-expanded', String(isOpen));
  jsSnippetToggle?.setAttribute('aria-expanded', String(isOpen));
  if (!isOpen) closeJsCommandMenus();
}

function closeJsCommandMenus(exceptMenu) {
  document.querySelectorAll('.js-command-menu.open').forEach((menu) => {
    if (menu === exceptMenu) return;
    menu.classList.remove('open');
    menu.setAttribute('aria-hidden', 'true');
    menu.closest('.js-command-group')?.classList.remove('open');
    document.querySelector(`[data-js-menu-trigger="${menu.dataset.jsMenu}"]`)?.setAttribute('aria-expanded', 'false');
  });
}

jsSnippetMenuBtn?.addEventListener('click', () => {
  setJsSnippetToolbarOpen(!jsSnippetToolbar.classList.contains('is-open'));
});

document.querySelectorAll('[data-css-menu-trigger]').forEach((button) => {
  button.addEventListener('click', () => {
    const menu = document.querySelector(`[data-css-menu="${button.dataset.cssMenuTrigger}"]`);
    if (!menu) return;
    const willOpen = !menu.classList.contains('open');
    closeCssCommandMenus(menu);
    menu.classList.toggle('open', willOpen);
    menu.setAttribute('aria-hidden', String(!willOpen));
    button.closest('.css-command-group')?.classList.toggle('open', willOpen);
    button.setAttribute('aria-expanded', String(willOpen));
  });
});

document.querySelectorAll('[data-css-snippet]').forEach((button) => {
  button.addEventListener('click', () => {
    insertCssSnippet(cssEditor, button.dataset.cssSnippet);
    updateSyntaxHighlight(cssEditor);
    updatePreview();
    emitCode();
    closeCssCommandMenus();
  });
});

document.querySelectorAll('[data-js-menu-trigger]').forEach((button) => {
  button.addEventListener('click', () => {
    const menu = document.querySelector(`[data-js-menu="${button.dataset.jsMenuTrigger}"]`);
    if (!menu) return;
    const willOpen = !menu.classList.contains('open');
    closeJsCommandMenus(menu);
    menu.classList.toggle('open', willOpen);
    menu.setAttribute('aria-hidden', String(!willOpen));
    button.closest('.js-command-group')?.classList.toggle('open', willOpen);
    button.setAttribute('aria-expanded', String(willOpen));
  });
});

document.querySelectorAll('[data-js-snippet]').forEach((button) => {
  button.addEventListener('click', () => {
    insertJavaScriptSnippet(jsEditor, button.dataset.jsSnippet);
    updateSyntaxHighlight(jsEditor);
    updatePreview();
    emitCode();
    closeJsCommandMenus();
  });
});

function closeHtmlCommandMenus(exceptMenu) {
  document.querySelectorAll('.html-command-menu.open').forEach((menu) => {
    if (menu === exceptMenu) return;
    menu.classList.remove('open');
    menu.setAttribute('aria-hidden', 'true');
    menu.closest('.html-command-group')?.classList.remove('open');
    document.querySelector(`[data-html-menu-trigger="${menu.dataset.htmlMenu}"]`)?.setAttribute('aria-expanded', 'false');
  });
}

document.querySelectorAll('[data-html-menu-trigger]').forEach((button) => {
  button.addEventListener('click', () => {
    const menu = document.querySelector(`[data-html-menu="${button.dataset.htmlMenuTrigger}"]`);
    if (!menu) return;
    const willOpen = !menu.classList.contains('open');
    closeHtmlCommandMenus(menu);
    menu.classList.toggle('open', willOpen);
    menu.setAttribute('aria-hidden', String(!willOpen));
    button.closest('.html-command-group')?.classList.toggle('open', willOpen);
    button.setAttribute('aria-expanded', String(willOpen));
  });
});

document.querySelectorAll('[data-html-snippet]').forEach((button) => {
  button.addEventListener('click', () => {
    insertHtmlSnippet(htmlEditor, button.dataset.htmlSnippet);
    updateSyntaxHighlight(htmlEditor);
    updatePreview();
    emitCode();
    closeHtmlCommandMenus();
  });
});

document.addEventListener('click', (event) => {
  if (event.target.closest('.css-command-group')) return;
  closeCssCommandMenus();
});

document.addEventListener('click', (event) => {
  if (event.target.closest('.js-command-group')) return;
  closeJsCommandMenus();
});

document.addEventListener('click', (event) => {
  if (event.target.closest('.html-command-group')) return;
  closeHtmlCommandMenus();
});

const snippetButtons = document.querySelectorAll('.snippet-toolbar button[data-snippet]');
snippetButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const snippetType = button.dataset.snippet;
    if (!snippetType) return;
    insertHtmlSnippet(htmlEditor, snippetType);
    updateSyntaxHighlight(htmlEditor);
    updatePreview();
    emitCode();
  });
});

socket.on('connect', () => {
  if (projectLoaded && currentUserLoaded) joinRoom();
});

// Panel collapse & focus behavior (robust init after DOM ready + delegation)
window.addEventListener('load', () => {
  const panelGrid = document.querySelector('.panel-grid');
  const previewPanel = document.querySelector('.preview-panel');
  const bottomSection = document.querySelector('.bottom-section');
  const editorPanels = document.querySelectorAll('.editor-panel');
  const htmlPanel = htmlEditor.closest('.editor-panel');
  const mobilePreviewQuery = window.matchMedia('(max-width: 760px)');

  let originalPreviewParent = bottomSection;
  const previewPlaceholder = document.createElement('div');
  previewPlaceholder.className = 'preview-placeholder';
  const mobilePreviewPlaceholder = document.createElement('div');
  mobilePreviewPlaceholder.className = 'preview-placeholder';

  function updateMobilePreviewPosition() {
    if (!htmlPanel || !previewPanel || !bottomSection) return;

    if (mobilePreviewQuery.matches) {
      // Focus mode manages its own preview position.
      if (panelGrid.classList.contains('is-focused')) return;

      if (!mobilePreviewPlaceholder.parentNode) {
        bottomSection.appendChild(mobilePreviewPlaceholder);
      }

      if (previewPlaceholder.parentNode) previewPlaceholder.remove();
      if (previewPanel.parentNode !== panelGrid || previewPanel.previousElementSibling !== htmlPanel) {
        htmlPanel.insertAdjacentElement('afterend', previewPanel);
      }
      return;
    }

    // Keep the preview next to the focused editor until focus mode is exited.
    if (panelGrid.classList.contains('is-focused') || !mobilePreviewPlaceholder.parentNode) return;

    mobilePreviewPlaceholder.parentNode.insertBefore(previewPanel, mobilePreviewPlaceholder);
    mobilePreviewPlaceholder.remove();
  }

  // Auto-move preview when both CSS and JS panels are minimized
  function updateAutoPreview() {
    if (!panelGrid || !previewPanel) return;
    if (mobilePreviewQuery.matches) {
      updateMobilePreviewPosition();
      return;
    }

    updateMobilePreviewPosition();
    // do not interfere with explicit focus mode
    if (panelGrid.classList.contains('is-focused')) return;

    const cssPanel = cssEditor ? cssEditor.closest('.editor-panel') : null;
    const jsPanel = jsEditor ? jsEditor.closest('.editor-panel') : null;
    const bothMin = cssPanel && jsPanel && cssPanel.classList.contains('minimized') && jsPanel.classList.contains('minimized');

    if (bothMin) {
      // move preview below grid if not already moved
      try {
        if (!previewPlaceholder.parentNode) {
          originalPreviewParent = previewPanel.parentNode || bottomSection;
          originalPreviewParent.appendChild(previewPlaceholder);
          panelGrid.parentNode.insertBefore(previewPanel, panelGrid.nextSibling);
        }
      } catch (err) {
        console.error('Auto move preview failed', err);
      }
    } else {
      // restore preview if it was auto-moved
      if (previewPlaceholder.parentNode) {
        try {
          originalPreviewParent.appendChild(previewPanel);
          previewPlaceholder.remove();
        } catch (err) {
          console.error('Auto restore preview failed', err);
        }
      }
    }
  }

  updateMobilePreviewPosition();
  mobilePreviewQuery.addEventListener('change', updateAutoPreview);

  // Delegated handler for click + touchend with simple dedupe to avoid double-triggers
  let lastHandled = { time: 0, node: null };
  function delegatedHandler(e) {
    const el = (e.target && e.target.closest) ? e.target.closest('.collapse-btn') : null;
    if (!el) return;

    const now = Date.now();
    if (lastHandled.node === el && now - lastHandled.time < 600) {
      return; // ignore duplicate events (touch + click)
    }
    lastHandled = { time: now, node: el };

    if (el.classList.contains('collapse-btn')) {
      const panel = el.closest('.editor-panel');
      if (!panel) return;

      const snippetToolbar = panel.querySelector('.snippet-toolbar');
      if (snippetToolbar === htmlSnippetToolbar) {
        setSnippetToolbarOpen(!snippetToolbar.classList.contains('is-open'));
        return;
      }
      if (snippetToolbar === cssSnippetToolbar) {
        setCssSnippetToolbarOpen(!snippetToolbar.classList.contains('is-open'));
        return;
      }
      if (snippetToolbar === jsSnippetToolbar) {
        setJsSnippetToolbarOpen(!snippetToolbar.classList.contains('is-open'));
        return;
      }

      panel.classList.toggle('minimized');
      // after toggling, update auto preview position
      updateAutoPreview();
      return;
    }

  }

  document.addEventListener('click', delegatedHandler, { passive: true });
  document.addEventListener('touchend', delegatedHandler, { passive: true });

  // Also attach direct listeners to buttons to improve reliability on some mobile devices
  document.querySelectorAll('.collapse-btn').forEach((b) => {
    b.addEventListener('click', delegatedHandler);
    b.addEventListener('touchend', delegatedHandler);
  });

  // Reordering: drag-and-drop for desktop, move up/down for touch
  const panelsContainer = document.querySelector('.panel-grid');
  let dragSrc = null;
  const placeholder = document.createElement('div');
  placeholder.className = 'placeholder';

  function handleDragStart(e, panel) {
    dragSrc = panel;
    panel.classList.add('dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', 'drag'); } catch(e) {}
    }
  }

  function handleDragEnd(e, panel) {
    if (dragSrc) dragSrc.classList.remove('dragging');
    dragSrc = null;
    placeholder.remove();
  }

  function handleDragOver(e) {
    if (e.preventDefault) e.preventDefault();
    const target = e.currentTarget;
    if (!dragSrc || target === dragSrc) return;
    const rect = target.getBoundingClientRect();
    const next = (e.clientY - rect.top) > (rect.height / 2);
    if (next) {
      target.parentNode.insertBefore(placeholder, target.nextSibling);
    } else {
      target.parentNode.insertBefore(placeholder, target);
    }
    e.dataTransfer.dropEffect = 'move';
    return false;
  }

  function handleDrop(e) {
    if (e.stopPropagation) e.stopPropagation();
    if (!dragSrc) return false;
    if (placeholder.parentNode) {
      panelsContainer.insertBefore(dragSrc, placeholder);
      placeholder.remove();
    }
    return false;
  }

  // Attach DnD to editor panels and preview panel
  document.querySelectorAll('.editor-panel, .preview-panel').forEach((panel) => {
    const handle = panel.querySelector('.drag-handle');
    if (handle) {
      panel.draggable = false;
      handle.draggable = false;
      handle.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        panel.draggable = true;
        handle.draggable = true;
      });
      handle.addEventListener('touchstart', () => {
        panel.draggable = true;
        handle.draggable = true;
      });
      handle.addEventListener('dragstart', (e) => handleDragStart(e, panel));
      handle.addEventListener('dragend', handleDragEnd);
      panel.addEventListener('dragenter', (e) => {
        if (e.preventDefault) e.preventDefault();
      });
      panel.addEventListener('dragover', handleDragOver);
      panel.addEventListener('drop', handleDrop);
      document.addEventListener('mouseup', () => {
        panel.draggable = false;
        handle.draggable = false;
      });
    }
  });

  // Move up / down buttons
  document.addEventListener('click', (e) => {
    const up = e.target.closest('.move-up');
    if (up) {
      const panel = up.closest('.editor-panel, .preview-panel');
      if (!panel) return;
      const prev = panel.previousElementSibling;
      if (prev && (prev.classList.contains('editor-panel') || prev.classList.contains('preview-panel'))) {
        panelsContainer.insertBefore(panel, prev);
      } else if (!panel.parentNode || panel.parentNode !== panelsContainer) {
        // if preview currently outside panel grid, move it to start
        panelsContainer.insertBefore(panel, panelsContainer.firstChild);
      }
      updateAutoPreview();
      return;
    }
    const down = e.target.closest('.move-down');
    if (down) {
      const panel = down.closest('.editor-panel, .preview-panel');
      if (!panel) return;
      const next = panel.nextElementSibling;
      if (next && (next.classList.contains('editor-panel') || next.classList.contains('preview-panel'))) {
        panelsContainer.insertBefore(next, panel);
      } else if (!panel.parentNode || panel.parentNode !== panelsContainer) {
        // move preview into end of panel grid
        panelsContainer.appendChild(panel);
      }
      updateAutoPreview();
      return;
    }
  });
});

// Heading menu logic (re-added)
const headingBtn = document.getElementById('headingBtn');
const headingMenu = document.getElementById('headingMenu');
const headingGroup = document.querySelector('.heading-group');

function closeHeadingMenu() {
  if (headingMenu) {
    headingMenu.classList.remove('open');
    headingMenu.setAttribute('aria-hidden', 'true');
    if (headingBtn) headingBtn.setAttribute('aria-expanded', 'false');
    if (headingGroup) headingGroup.classList.remove('open');
  }
}

function openHeadingMenu() {
  if (headingMenu) {
    headingMenu.classList.add('open');
    headingMenu.setAttribute('aria-hidden', 'false');
    if (headingBtn) headingBtn.setAttribute('aria-expanded', 'true');
    if (headingGroup) headingGroup.classList.add('open');
  }
}

const formatBtn = document.getElementById('formatBtn');
const formatMenu = document.getElementById('formatMenu');
const formatGroup = document.querySelector('.format-group');
const breakBtn = document.getElementById('breakBtn');
const breakMenu = document.getElementById('breakMenu');
const breakGroup = document.querySelector('.break-group');
const listBtn = document.getElementById('listBtn');
const listMenu = document.getElementById('listMenu');
const listGroup = document.querySelector('.list-group');

if (headingBtn && headingMenu) {
  headingBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const isOpen = headingMenu.classList.contains('open');
    if (isOpen) closeHeadingMenu(); else openHeadingMenu();
  });

  headingMenu.querySelectorAll('button[data-heading]').forEach((b) => {
    b.addEventListener('click', (e) => {
      const h = b.dataset.heading;
      insertHtmlSnippet(htmlEditor, h);
      updateSyntaxHighlight(htmlEditor);
      closeHeadingMenu();
      updatePreview();
      emitCode();
    });
  });
}

function closeFormatMenu() {
  if (formatMenu) {
    formatMenu.classList.remove('open');
    formatMenu.setAttribute('aria-hidden', 'true');
    if (formatBtn) formatBtn.setAttribute('aria-expanded', 'false');
    if (formatGroup) formatGroup.classList.remove('open');
  }
}

function openFormatMenu() {
  if (formatMenu) {
    formatMenu.classList.add('open');
    formatMenu.setAttribute('aria-hidden', 'false');
    if (formatBtn) formatBtn.setAttribute('aria-expanded', 'true');
    if (formatGroup) formatGroup.classList.add('open');
  }
}

if (formatBtn && formatMenu) {
  formatBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const isOpen = formatMenu.classList.contains('open');
    if (isOpen) closeFormatMenu(); else openFormatMenu();
  });

  formatMenu.querySelectorAll('button[data-format]').forEach((b) => {
    b.addEventListener('click', (e) => {
      const tag = b.dataset.format;
      insertHtmlSnippet(htmlEditor, tag);
      updateSyntaxHighlight(htmlEditor);
      closeFormatMenu();
      updatePreview();
      emitCode();
    });
  });
}

function closeBreakMenu() {
  if (breakMenu) {
    breakMenu.classList.remove('open');
    breakMenu.setAttribute('aria-hidden', 'true');
    if (breakBtn) breakBtn.setAttribute('aria-expanded', 'false');
    if (breakGroup) breakGroup.classList.remove('open');
  }
}

function openBreakMenu() {
  if (breakMenu) {
    breakMenu.classList.add('open');
    breakMenu.setAttribute('aria-hidden', 'false');
    if (breakBtn) breakBtn.setAttribute('aria-expanded', 'true');
    if (breakGroup) breakGroup.classList.add('open');
  }
}

if (breakBtn && breakMenu) {
  breakBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const isOpen = breakMenu.classList.contains('open');
    if (isOpen) closeBreakMenu(); else openBreakMenu();
  });

  breakMenu.querySelectorAll('button[data-break]').forEach((b) => {
    b.addEventListener('click', (e) => {
      const tag = b.dataset.break;
      insertHtmlSnippet(htmlEditor, tag);
      updateSyntaxHighlight(htmlEditor);
      closeBreakMenu();
      updatePreview();
      emitCode();
    });
  });
}

function closeListMenu() {
  if (listMenu) {
    listMenu.classList.remove('open');
    listMenu.setAttribute('aria-hidden', 'true');
    if (listBtn) listBtn.setAttribute('aria-expanded', 'false');
    if (listGroup) listGroup.classList.remove('open');
  }
}

function openListMenu() {
  if (listMenu) {
    listMenu.classList.add('open');
    listMenu.setAttribute('aria-hidden', 'false');
    if (listBtn) listBtn.setAttribute('aria-expanded', 'true');
    if (listGroup) listGroup.classList.add('open');
  }
}

if (listBtn && listMenu) {
  listBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    const isOpen = listMenu.classList.contains('open');
    if (isOpen) closeListMenu(); else openListMenu();
  });

  listMenu.querySelectorAll('button[data-list]').forEach((button) => {
    button.addEventListener('click', () => {
      insertHtmlSnippet(htmlEditor, button.dataset.list);
      updateSyntaxHighlight(htmlEditor);
      closeListMenu();
      updatePreview();
      emitCode();
    });
  });
}

// Close menus when clicking outside and with Escape
 document.addEventListener('click', (e) => {
   if (headingMenu && !headingMenu.contains(e.target) && e.target !== headingBtn) {
     closeHeadingMenu();
   }
   if (formatMenu && !formatMenu.contains(e.target) && e.target !== formatBtn) {
     closeFormatMenu();
   }
   if (breakMenu && !breakMenu.contains(e.target) && e.target !== breakBtn) {
     closeBreakMenu();
   }
   if (listMenu && !listMenu.contains(e.target) && e.target !== listBtn) {
     closeListMenu();
   }
 });

document.addEventListener('keydown', (e) => {
  if (projectId && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveProject();
    return;
  }

  if (e.key === 'Escape') {
    closeHeadingMenu();
    closeFormatMenu();
    closeBreakMenu();
    closeListMenu();
  }
});

socket.on('room-state', ({ state, users }) => {
  const isEmptyState = !state.html && !state.css && !state.js;
  if (!(projectId && isEmptyState)) applyRemoteState(state);
  renderUsers(users);
});

socket.on('code-update', (state) => {
  if (!isApplyingRemote) {
    applyRemoteState(state);
  }
});

socket.on('room-error', ({ error }) => {
  statusBox.textContent = error || 'Não foi possível entrar na sala de colaboração.';
});

socket.on('user-joined', ({ name: joinedName, users }) => {
  if (Array.isArray(users)) renderUsers(users);
  statusBox.textContent = `${joinedName} entrou na sala`;
});

socket.on('user-left', ({ name: leftName, users }) => {
  if (Array.isArray(users)) renderUsers(users);
  statusBox.textContent = `${leftName} saiu da sala`;
});

[htmlEditor, cssEditor, jsEditor].forEach((editor) => {
  editor.addEventListener('input', () => {
    updateSyntaxHighlight(editor);
    updatePreview();
    emitCode();
  });

  editor.addEventListener('keydown', (event) => {
    if (editor === cssEditor && event.key === '{' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      const value = editor.value;
      editor.value = `${value.slice(0, start)}{}${value.slice(end)}`;
      editor.selectionStart = editor.selectionEnd = start + 1;
      updatePreview();
      updateSyntaxHighlight(editor);
      emitCode();
      return;
    }

    if (editor === cssEditor && event.key === '}' && editor.selectionStart === editor.selectionEnd && editor.value[editor.selectionStart] === '}') {
      event.preventDefault();
      const nextCursorPosition = editor.selectionStart + 1;
      editor.selectionStart = editor.selectionEnd = nextCursorPosition;
      return;
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      insertIndentedNewline(editor);
      updatePreview();
      updateSyntaxHighlight(editor);
      emitCode();
      return;
    }

    if (event.key !== 'Tab') return;
    event.preventDefault();

    let handled = false;
    if (editor === htmlEditor) {
      handled = expandHtmlTagSnippet(editor);
    }

    if (!handled) {
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      const value = editor.value;
      editor.value = value.slice(0, start) + '  ' + value.slice(end);
      editor.selectionStart = editor.selectionEnd = start + 2;
    }

    updatePreview();
    updateSyntaxHighlight(editor);
    emitCode();
  });
});

projectTitleInput.addEventListener('input', () => {
  projectDescription.textContent = projectTitleInput.value.trim() || 'Projeto sem título';
  markProjectUnsaved();
});

async function loadProject() {
  if (!projectId) return;

  setSaveStatus('Carregando...', 'saving');
  try {
    const response = await fetch(`/api/projects/${projectId}`);
    const data = await response.json();
    if (!response.ok) {
      window.location.assign(response.status === 401 ? '/login' : '/dashboard');
      return;
    }

    htmlEditor.value = data.project.html;
    cssEditor.value = data.project.css;
    jsEditor.value = data.project.js;
    projectTitleInput.value = data.project.title;
    projectDescription.textContent = `Projeto • ${data.project.title}`;
    document.title = `${data.project.title} — Edito Cab`;
    updateAllSyntaxHighlights();
    updatePreview();
    projectLoaded = true;
    setSaveStatus('Salvo');
    updateSaveButton();
    if (socket.connected) joinRoom();
  } catch {
    setSaveStatus('Erro ao carregar', 'error');
  }
}

async function loadCurrentUserName() {
  try {
    const response = await fetch('/api/auth/me');
    const data = await response.json();
    if (data.user?.name) memberName = data.user.name;
  } catch {
    // Em links antigos sem sessão, mantém o nome temporário de visitante.
  } finally {
    currentUserLoaded = true;
    if (projectLoaded && socket.connected) joinRoom();
  }
}

window.addEventListener('load', async () => {
  updateAllSyntaxHighlights();
  updatePreview();
  await loadCurrentUserName();
  if (isRemixProject) {
    duplicateProject();
    return;
  }
  loadProject();
});
