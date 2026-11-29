/* ReelForge renderer — talks to the main process only through window.rf */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false && k !== '') el.append(k instanceof Node ? k : String(k));
  return el;
};
const call = (ch, ...a) => window.rf.invoke(ch, ...a);

const state = { info: null, projects: [], current: null, skills: [], hooks: null, activeTask: null, taskEnd: {}, music: null, playing: false };

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.add('hidden'), 2600);
}
const fail = (e) => { toast(`✖ ${e.message || e}`); logLine(`✖ ${e.message || e}`, 'err'); };

// ── views ──
function show(view) {
  $$('.view').forEach((v) => v.classList.toggle('hidden', v.id !== `view-${view}`));
  if (view !== 'project') { state.current = null; renderProjectList(); }
  if (view === 'skills') loadSkills();
}
document.addEventListener('click', (e) => {
  const nav = e.target.closest('[data-nav]');
  if (nav) show(nav.dataset.nav);
});

// ── log / tasks ──
function logLine(text, cls) {
  const log = $('#log');
  const atBottom = log.scrollTop + log.clientHeight >= log.scrollHeight - 30;
  log.append(h('span', { class: cls || '' }, text + '\n'));
  while (log.childNodes.length > 4000) log.firstChild.remove();
  if (atBottom) log.scrollTop = log.scrollHeight;
}
window.rf.onTask((kind, p) => {
  if (kind === 'start') {
    state.activeTask = p.id;
    logLine(`▶ ${p.label}`, 'hd');
    $('#task-status').textContent = `en curso: ${p.label}`;
    $('#cancel').disabled = false;
  } else if (kind === 'line') {
    const cls = /✖|error|Error/.test(p.line) ? 'err' : /✔|✓/.test(p.line) ? 'ok' : '';
    logLine(p.line, cls);
  } else {
    const word = { ok: '✔ listo', error: '✖ falló', cancelled: '⚠ cancelado' }[p.status];
    logLine(`${word} · ${p.label}`, p.status === 'ok' ? 'ok' : 'err');
    if (state.activeTask === p.id) {
      state.activeTask = null;
      $('#cancel').disabled = true;
      $('#task-status').textContent = '';
    }
    toast(`${word}: ${p.label}`);
    state.taskEnd[p.id]?.(p);
    delete state.taskEnd[p.id];
  }
});
$('#cancel').onclick = () => state.activeTask && call('task:cancel', state.activeTask);
$('#clear-log').onclick = () => ($('#log').textContent = '');

async function task(ch, ...args) {
  try {
    const id = await call(ch, ...args);
    return new Promise((res) => (state.taskEnd[id] = res));
  } catch (e) { fail(e); return { status: 'error' }; }
}

// ── projects sidebar ──
async function loadProjects() {
  state.projects = await call('projects:list');
  renderProjectList();
}
function renderProjectList() {
  const ul = $('#projects');
  ul.replaceChildren(...state.projects.map((p) => {
    const pr = state.info.presets[p.meta.preset];
    return h('li', { class: state.current?.dir === p.dir ? 'active' : '', onclick: () => openProject(p.dir) },
      h('div', { class: 't' }, p.meta.title || p.slug),
      h('div', { class: 's' }, `${pr?.label || p.meta.preset} · ${p.meta.duration}s · ${new Date(p.mtime).toLocaleDateString()}`));
  }));
  $('#proj-count').textContent = state.projects.length ? `(${state.projects.length})` : '';
}

const fillSelect = (sel, entries, value) => {
  sel.replaceChildren(...entries.map(([v, label]) => h('option', { value: v }, label)));
  if (value != null) sel.value = value;
};
const presetEntries = () => Object.entries(state.info.presets).map(([k, p]) => [k, `${p.label} · ${p.width}×${p.height} · ≤${p.maxSeconds}s`]);
const themeEntries = () => Object.keys(state.info.themes).map((k) => [k, k]);

// ── new project + hooks ──
$('#new-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  data.duration = Number(data.duration);
  try {
    const dir = await call('project:create', data);
    e.target.reset();
    toast('✔ Proyecto creado');
    await loadProjects();
    openProject(dir);
  } catch (err) { fail(err); }
});

// Minimal project, then the guide chat does the rest (idea → research → script → skills → generate).
$('#new-chat').onclick = async () => {
  const f = $('#new-form');
  const data = Object.fromEntries(new FormData(f));
  data.title = data.title.trim() || 'Nuevo reel';
  data.duration = Number(data.duration);
  try {
    const dir = await call('project:create', data);
    f.reset();
    await loadProjects();
    await openProject(dir);
    selectTab('chat');
    $('#chat-input').focus();
  } catch (err) { fail(err); }
};

$('#open-hooks').onclick = async () => {
  const panel = $('#hooks-panel');
  panel.classList.toggle('hidden');
  if (!state.hooks) {
    state.hooks = await call('hooks:list');
    if (!state.hooks.length) {
      $('#hook-list').replaceChildren(h('p', { class: 'muted' }, 'La base de hooks no está clonada. Ve a Skills → “Clonar / actualizar repos”.'));
      return;
    }
  }
  renderHooks();
};
$('#hook-search').oninput = () => renderHooks();
function renderHooks() {
  if (!state.hooks?.length) return;
  const q = $('#hook-search').value.toLowerCase();
  const out = [];
  for (const c of state.hooks) {
    const hs = c.hooks.filter((x) => !q || (x.formula + x.example).toLowerCase().includes(q));
    if (!hs.length) continue;
    out.push(h('div', { class: 'cat' }, c.name));
    for (const x of hs) out.push(h('div', { class: 'h', onclick: () => pickHook(x) }, x.formula, h('div', { class: 'ex' }, `ej.: ${x.example}`)));
  }
  $('#hook-list').replaceChildren(...out);
}
function pickHook(x) {
  const box = $('#hook-fill');
  if (!x.placeholders.length) {
    $('#new-hook').value = x.formula;
    $('#hooks-panel').classList.add('hidden');
    return;
  }
  const inputs = x.placeholders.map((p) => h('input', { placeholder: p, 'data-ph': p }));
  const preview = h('div', { class: 'muted' }, x.formula);
  const values = () => Object.fromEntries(inputs.map((i) => [i.dataset.ph, i.value]));
  inputs.forEach((i) => (i.oninput = async () => (preview.textContent = await call('hooks:fill', x.formula, values()))));
  box.replaceChildren(
    h('b', {}, 'Rellena los huecos'), ...inputs, preview,
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'primary', onclick: async () => {
        $('#new-hook').value = await call('hooks:fill', x.formula, values());
        $('#hooks-panel').classList.add('hidden');
        box.classList.add('hidden');
      } }, 'Usar este hook'),
      h('button', { type: 'button', class: 'ghost', onclick: () => box.classList.add('hidden') }, 'Cancelar')));
  box.classList.remove('hidden');
  inputs[0].focus();
}

// ── project view ──
async function openProject(dir) {
  try {
    const info = await call('project:get', dir);
    state.current = info;
    show('project');
    state.current = info;
    renderProjectList();
    renderProject(true);
    loadChat(dir);
  } catch (e) { fail(e); }
}

function renderProject(reloadFrame) {
  const { meta, dir, slug } = state.current;
  $('#p-title').textContent = meta.title || slug;
  $('#p-dir').textContent = dir;
  const f = $('#edit-form');
  fillSelect($('#e-preset'), presetEntries(), meta.preset);
  fillSelect($('#e-theme'), themeEntries(), meta.theme);
  for (const k of ['title', 'duration', 'handle', 'hook', 'script', 'cta']) f.elements[k].value = meta[k] ?? '';
  renderRenders();
  renderPipeline();
  if (reloadFrame) loadFrame();
}

$('#p-open-folder').onclick = () => call('shell:open', state.current.dir);
$('#p-open-html').onclick = () => call('shell:open', state.current.dir + '\\index.html');

function selectTab(name) {
  $$('.tabs button').forEach((x) => x.classList.toggle('active', x.dataset.tab === name));
  $$('.tab').forEach((t) => t.classList.toggle('hidden', t.id !== `tab-${name}`));
}
$$('.tabs button').forEach((b) => (b.onclick = () => selectTab(b.dataset.tab)));

async function saveProject(regen) {
  const data = Object.fromEntries(new FormData($('#edit-form')));
  data.duration = Number(data.duration);
  try {
    state.current = await call('project:save', state.current.dir, data, regen);
    renderProject(regen);
    loadProjects();
    toast(regen ? '✔ Guardado y plantilla regenerada' : '✔ Datos guardados');
  } catch (e) { fail(e); }
}
$('#edit-form').addEventListener('submit', (e) => { e.preventDefault(); saveProject(true); });
$('#save-only').onclick = () => saveProject(false);

// ── preview iframe + GSAP transport ──
const frame = $('#frame');
const timeline = () => { try { return frame.contentWindow?.__timelines?.main; } catch { return null; } };

function loadFrame() {
  const { slug, meta } = state.current;
  const p = state.info.presets[meta.preset];
  frame.width = p.width;
  frame.height = p.height;
  frame.style.width = p.width + 'px';
  frame.style.height = p.height + 'px';
  state.playing = false;
  $('#play').textContent = '▶';
  frame.src = `rf://app/proj/${encodeURIComponent(slug)}/index.html?t=${Date.now()}`;
  fitStage();
}
function fitStage() {
  if (!state.current) return;
  const p = state.info.presets[state.current.meta.preset];
  const wrap = $('.stage-wrap').getBoundingClientRect();
  const s = Math.min((wrap.width - 24) / p.width, (wrap.height - 24) / p.height);
  frame.style.transform = `scale(${s})`;
  const st = $('#stage');
  st.style.width = p.width * s + 'px';
  st.style.height = p.height * s + 'px';
}
new ResizeObserver(fitStage).observe($('.stage-wrap'));
frame.addEventListener('load', () => {
  const tl = timeline();
  // Poster frame: elements animate in from opacity 0, so t=0 looks empty.
  if (tl) { tl.pause(); tl.seek(Math.min(1.5, tl.duration() * 0.15)); }
  else logLine('⚠ La composición no expone window.__timelines.main: la vista previa no se puede controlar.', 'err');
});

$('#play').onclick = () => {
  const tl = timeline();
  if (!tl) return;
  state.playing = !state.playing;
  if (state.playing) { if (tl.progress() >= 1) tl.progress(0); tl.play(); } else tl.pause();
  $('#play').textContent = state.playing ? '❚❚' : '▶';
};
$('#scrub').oninput = (e) => {
  const tl = timeline();
  if (!tl) return;
  state.playing = false;
  $('#play').textContent = '▶';
  tl.pause();
  tl.progress(e.target.value / 1000);
};
$('#reload').onclick = () => state.current && loadFrame();
(function tick() {
  const tl = timeline();
  if (tl && state.current) {
    if (document.activeElement !== $('#scrub')) $('#scrub').value = Math.round(tl.progress() * 1000);
    $('#time').textContent = `${tl.time().toFixed(1)}/${tl.duration().toFixed(1)}s`;
    if (state.playing && tl.progress() >= 1) { state.playing = false; $('#play').textContent = '▶'; }
  }
  requestAnimationFrame(tick);
})();

// ── AI + skills pipeline ──
function renderPipeline() {
  const sel = new Set(state.current.meta.pipeline || []);
  const q = $('#skill-filter').value.toLowerCase();
  const out = [];
  for (const r of state.skills) {
    const items = r.skills.filter((s) => !q || `${s.name} ${s.labelEs || ''} ${r.repo}`.toLowerCase().includes(q));
    if (!items.length) continue;
    out.push(h('div', { class: 'grp' }, `${r.repo}${r.cloned ? '' : ' · sin clonar'}`));
    for (const s of items) {
      const cb = h('input', { type: 'checkbox', checked: sel.has(s.id), onchange: () => togglePipe(s.id, cb.checked) });
      out.push(h('label', {}, cb, h('span', {}, s.labelEs || s.name, ' ', h('span', { class: 'r' }, s.name))));
    }
  }
  $('#pipeline').replaceChildren(...(out.length ? out : [h('p', { class: 'muted' }, 'No hay skills. Clónalas desde la vista Skills.')]));
  $('#pipe-count').textContent = `(${sel.size} elegidas)`;
}
$('#skill-filter').oninput = () => state.current && renderPipeline();
async function togglePipe(id, on) {
  const set = new Set(state.current.meta.pipeline || []);
  on ? set.add(id) : set.delete(id);
  state.current = await call('project:save', state.current.dir, { pipeline: [...set] }, false);
  $('#pipe-count').textContent = `(${set.size} elegidas)`;
}
$('#gen-mode').onchange = () => $('#gen-instr-wrap').classList.toggle('hidden', $('#gen-mode').value !== 'custom');
$('#gen-run').onclick = async () => {
  const mode = $('#gen-mode').value;
  const instructions = $('#gen-instr').value.trim();
  if (mode === 'custom' && !instructions) return toast('Escribe la instrucción');
  const r = await task('run:generate', state.current.dir, { mode, instructions });
  if (r.status === 'ok') { await refresh(); loadFrame(); }
};

// ── render + outputs ──
const dir = () => state.current.dir;
$('#r-render').onclick = async () => {
  const r = await task('run:render', dir(), { quality: $('#r-quality').value, format: $('#r-format').value });
  if (r.status === 'ok') refresh();
};
$('#r-validate').onclick = () => task('run:validate', dir());
$('#r-snapshot').onclick = async () => { await task('run:snapshot', dir()); refresh(); };
$('#r-preview').onclick = () => task('run:preview', dir());
$('#r-stop').onclick = () => task('run:stopPreview', dir());

async function refresh() {
  if (!state.current) return;
  state.current = await call('project:get', state.current.dir);
  renderRenders();
}
const fmtSize = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);
function renderRenders() {
  const { renders, slug } = state.current;
  const ul = $('#renders');
  if (!renders.length) return ul.replaceChildren(h('li', { class: 'muted' }, 'Aún no hay salidas. Renderiza el proyecto.'));
  ul.replaceChildren(...renders.map((r) => {
    const isVid = /\.(mp4|webm|mov)$/i.test(r.name);
    const isImg = /\.(png|jpe?g|gif)$/i.test(r.name);
    return h('li', {},
      h('span', { class: 'n', title: r.path }, r.name),
      h('span', { class: 'muted tiny' }, fmtSize(r.size)),
      (isVid || isImg) && h('button', { class: 'ghost small', onclick: () => playOutput(slug, r, isVid) }, isVid ? '▶ Ver' : '👁 Ver'),
      h('button', { class: 'ghost small', onclick: () => call('shell:open', r.path) }, 'Abrir'),
      h('button', { class: 'ghost small', onclick: () => call('shell:reveal', r.path) }, '📂'));
  }));
}
function playOutput(slug, r, isVid) {
  const url = `rf://app/proj/${encodeURIComponent(slug)}/renders/${encodeURIComponent(r.name)}?t=${r.mtime}`;
  const v = $('#video');
  if (isVid) { v.src = url; v.classList.remove('hidden'); v.play().catch(() => {}); }
  else call('shell:open', r.path);
}

// ── ffmpeg tools ──
$$('[data-ff]').forEach((b) => (b.onclick = async () => {
  const tool = b.dataset.ff;
  const opts = {};
  if (tool === 'thumb') opts.at = $('#thumb-at').value;
  if (tool === 'trim') { opts.start = $('#trim-start').value; opts.end = $('#trim-end').value; }
  if (tool === 'music') {
    if (!state.music) return toast('Elige primero un archivo de audio');
    opts.music = state.music; opts.duck = $('#duck').checked;
  }
  await task('run:ffmpeg', dir(), tool, opts);
  refresh();
}));
$('#pick-music').onclick = async () => {
  const p = await call('dialog:file', 'audio');
  if (p) { state.music = p; $('#music-name').textContent = p.split(/[\\/]/).pop(); }
};
$('#pick-reframe').onclick = async () => {
  const p = await call('dialog:file', 'video');
  if (p) await task('run:ffmpeg', dir(), 'reframe', { input: p });
};

// ── skills view ──
async function loadSkills() {
  state.skills = await call('skills:list');
  renderSkills();
}
$('#skills-search').oninput = () => renderSkills();
function renderSkills() {
  const q = $('#skills-search').value.toLowerCase();
  const list = $('#skills-list');
  list.replaceChildren(...state.skills.map((r) => {
    const items = r.skills.filter((s) => !q || `${s.name} ${s.labelEs || ''} ${s.category || ''}`.toLowerCase().includes(q));
    if (q && !items.length) return null;
    const inst = r.skills.filter((s) => s.installed).length;
    return h('div', { class: 'repo' },
      h('div', { class: 'repo-head' },
        h('b', {}, r.repo),
        h('div', { class: 'row' },
          h('span', { class: `badge ${r.cloned ? 'ok' : 'no'}` }, r.cloned ? 'clonado' : 'sin clonar'),
          h('span', { class: 'badge' }, `${inst}/${r.skills.length} instaladas`))),
      ...items.map((s) => h('div', { class: 'skill-row' },
        h('span', { class: 'n' }, s.labelEs || s.name, ' ', h('span', { class: 'muted tiny' }, s.name)),
        h('span', { class: 'c' }, s.category || ''),
        h('button', { class: 'ghost small', disabled: !r.cloned, onclick: () => describeSkill(s) }, 'Info'),
        h('button', { class: s.installed ? 'ghost small' : 'primary small', disabled: !r.cloned, onclick: () => toggleSkill(s) },
          s.installed ? 'Desinstalar' : 'Instalar'))));
  }).filter(Boolean));
}
async function describeSkill(s) {
  try { logLine(`── ${s.name} ──\n${await call('skills:describe', s.id)}`); } catch (e) { fail(e); }
}
async function toggleSkill(s) {
  try {
    if (s.installed) await call('skills:uninstall', s.id);
    else logLine(`✔ enlazada en ${await call('skills:install', s.id)}`, 'ok');
    await loadSkills();
  } catch (e) { fail(e); }
}
$('#sync-skills').onclick = async () => { await task('run:syncSkills'); state.hooks = null; loadSkills(); };
$('#run-doctor').onclick = () => task('run:doctor');

// ── guided chat ──
// The main process runs `claude -p` per turn and streams `chat:event`s; replies end with ```rf-action
// JSON blocks that become cards here. Nothing is installed or generated until the user clicks.
const chat = { dir: null, messages: [], stage: 'idea', stages: [], busy: null, live: null };
const ACTION_RE = /```rf-action[^\S\n]*\n[\s\S]*?```/g;
const visibleText = (t) => {
  t = t.replace(ACTION_RE, '');
  const open = t.indexOf('```rf-action');
  if (open !== -1) t = t.slice(0, open);
  return t.replace(/\n{3,}/g, '\n\n').trimEnd();
};
const QUICK = [
  'Tengo una idea, ayúdame a pulirla',
  'Investiga qué funciona ahora en mi nicho',
  'Escribe un guion para este proyecto',
  '¿Qué skills me recomiendas para este reel?',
];
const TOOL_ICON = { WebSearch: '🔎', WebFetch: '🌐', Read: '📖', Glob: '🗂', Grep: '🔍' };

// Tiny, safe markdown: paragraphs, "- " lists, headings, **bold** and `code`; everything is text nodes.
function inline(text) {
  const out = [];
  for (const part of text.split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**')) out.push(h('b', {}, part.slice(2, -2)));
    else if (part.startsWith('`') && part.endsWith('`')) out.push(h('code', {}, part.slice(1, -1)));
    else out.push(part);
  }
  return out;
}
function md(text) {
  const box = h('div', { class: 'md' });
  for (const block of String(text || '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    if (lines.every((l) => /^\s*([-*•]|\d+[.)])\s+/.test(l))) {
      const ordered = /^\s*\d/.test(lines[0]);
      box.append(h(ordered ? 'ol' : 'ul', {}, lines.map((l) => h('li', {}, inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ''))))));
    } else if (/^#{1,4}\s/.test(lines[0]) && lines.length === 1) {
      box.append(h('h4', {}, inline(lines[0].replace(/^#+\s*/, ''))));
    } else {
      box.append(h('p', {}, lines.flatMap((l, i) => (i ? [h('br'), ...inline(l)] : inline(l)))));
    }
  }
  return box;
}

async function loadChat(dir) {
  try {
    const c = await call('chat:get', dir);
    Object.assign(chat, { dir, messages: c.messages, stage: c.stage, stages: c.stages, live: null });
    renderChat();
  } catch (e) { fail(e); }
}

function renderStages() {
  const idx = chat.stages.findIndex(([k]) => k === chat.stage);
  $('#chat-stages').replaceChildren(...chat.stages.map(([k, label], i) =>
    h('li', { class: i < idx ? 'done' : i === idx ? 'now' : '' }, h('span', {}, i < idx ? '✓' : String(i + 1)), label)));
}

function renderChat() {
  renderStages();
  const box = $('#chat-msgs');
  const nodes = chat.messages.map((m, mi) => bubble(m, mi));
  if (!chat.messages.length) {
    nodes.push(h('div', { class: 'msg assistant intro' },
      md('¡Hola! Soy tu guía para este reel. Vamos paso a paso: **idea → investigación → guion → skills → generar**.\n\nCuéntame de qué va el video, para quién es y en qué plataforma lo publicarás. Yo investigo, te propongo el guion y te sugiero qué skills usar (e instalo las que falten si me lo confirmas).')));
  }
  if (chat.live) nodes.push(chat.live.el);
  box.replaceChildren(...nodes);
  $('#chat-chips').replaceChildren(...(chat.messages.length ? [] : QUICK.map((q) => h('button', { class: 'chip', onclick: () => sendChat(q) }, q))));
  setBusy(chat.busy);
  box.scrollTop = box.scrollHeight;
}

function bubble(m, mi) {
  const el = h('div', { class: `msg ${m.role}` }, m.role === 'user' ? h('div', { class: 'plain' }, m.text) : md(m.text));
  if (m.role === 'assistant') (m.actions || []).forEach((a, ai) => el.append(actionCard(a, mi, ai)));
  if (m.cost) el.append(h('div', { class: 'cost' }, `$${m.cost.toFixed(3)}`));
  return el;
}

function setBusy(id) {
  chat.busy = id;
  $('#chat-send').disabled = !!id;
  $('#chat-stop').classList.toggle('hidden', !id);
  $$('#chat-msgs .act button').forEach((b) => (b.disabled = !!id || b.dataset.locked === '1'));
}

async function sendChat(text) {
  text = String(text || '').trim();
  if (!text || chat.busy || !chat.dir) return;
  $('#chat-input').value = '';
  chat.messages.push({ role: 'user', text, ts: Date.now() });
  const status = h('div', { class: 'status' }, 'pensando…');
  const body = h('div', { class: 'plain' });
  chat.live = { el: h('div', { class: 'msg assistant live' }, body, status), body, status, text: '', dir: chat.dir };
  renderChat();
  try {
    setBusy(await call('chat:send', chat.dir, text));
  } catch (e) { chat.live = null; fail(e); renderChat(); }
}

window.rf.onChat((p) => {
  const live = chat.live;
  if (!live || (chat.busy && p.id !== chat.busy)) return;
  const box = $('#chat-msgs');
  const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 40;
  if (p.kind === 'delta') {
    live.text += p.text;
    live.body.textContent = visibleText(live.text);
    live.status.textContent = live.text.includes('```rf-action') ? 'preparando opciones…' : 'escribiendo…';
  } else if (p.kind === 'break') {
    if (live.text) live.text += '\n\n';
  } else if (p.kind === 'tool') {
    for (const t of p.tools) {
      const line = `${TOOL_ICON[t.name] || '⚙'} ${t.name}${t.hint ? ': ' + t.hint : ''}`;
      live.status.textContent = line;
      logLine(`[chat] ${line}`);
    }
  } else if (p.kind === 'done') {
    chat.live = null;
    chat.busy = null;
    if (live.dir === chat.dir) {
      chat.messages.push(p.message);
      chat.stage = p.stage;
    }
    renderChat();
    return;
  } else if (p.kind === 'error') {
    chat.live = null;
    chat.busy = null;
    renderChat();
    const last = chat.messages[chat.messages.length - 1];
    $('#chat-msgs').append(h('div', { class: 'msg error' }, `✖ ${p.text}`,
      last?.role === 'user' ? h('button', { class: 'ghost small', onclick: () => { chat.messages.pop(); sendChat(last.text); } }, 'Reintentar') : null));
    logLine(`✖ chat: ${p.text}`, 'err');
    return;
  }
  if (stick) box.scrollTop = box.scrollHeight;
});

$('#chat-send').onclick = () => sendChat($('#chat-input').value);
$('#chat-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat(e.target.value); }
});
$('#chat-stop').onclick = () => chat.busy && call('task:cancel', chat.busy);
$('#chat-reset').onclick = async () => {
  if (chat.busy || !chat.dir) return;
  const c = await call('chat:reset', chat.dir);
  Object.assign(chat, { messages: c.messages, stage: c.stage, live: null });
  renderChat();
  toast('Conversación reiniciada');
};

// ── action cards ──
const findSkill = (id) => {
  for (const r of state.skills) for (const s of r.skills) if (s.id === id || s.name === id) return { r, s };
  return null;
};
const skillStatus = ({ r, s }) => (s.installed ? ['instalada', 'ok'] : r.cloned ? ['sin instalar', 'warn'] : ['requiere clonar', 'no']);

async function markAction(mi, ai, done) {
  const a = chat.messages[mi]?.actions?.[ai];
  if (a) a.done = done;
  await call('chat:mark', chat.dir, mi, ai, done).catch(() => {});
}

// Clones missing repos, installs missing skills and adds them to the pipeline. Returns the ids added.
async function installAndUse(ids, install) {
  const found = ids.map(findSkill).filter(Boolean);
  for (const repo of new Set(found.filter((f) => !f.r.cloned).map((f) => f.r.repo))) {
    const r = await task('skills:cloneRepo', repo);
    if (r.status !== 'ok') throw new Error(`no se pudo clonar ${repo}`);
  }
  state.skills = await call('skills:list');
  const fresh = ids.map(findSkill).filter(Boolean);
  if (install) {
    for (const { s } of fresh.filter((f) => !f.s.installed)) logLine(`✔ ${s.name} enlazada en ${await call('skills:install', s.id)}`, 'ok');
    state.skills = await call('skills:list');
  }
  const set = new Set(state.current.meta.pipeline || []);
  fresh.forEach(({ s }) => set.add(s.id));
  state.current = await call('project:save', state.current.dir, { pipeline: [...set] }, false);
  renderPipeline();
  if (!$('#view-skills').classList.contains('hidden')) renderSkills();
  return fresh.map(({ s }) => s.labelEs || s.name);
}

function actionCard(a, mi, ai) {
  const done = a.done;
  const card = h('div', { class: `act ${a.type}${done ? ' is-done' : ''}` });
  const btn = (label, cls, fn) => {
    const b = h('button', { class: cls, onclick: async () => {
      setBusy('action');
      try { await fn(); } catch (e) { fail(e); }
      if (chat.busy === 'action') setBusy(null);
    } }, label);
    if (done) { b.disabled = true; b.dataset.locked = '1'; }
    return b;
  };
  const doneNote = (t) => done && h('div', { class: 'done-note' }, `✓ ${typeof done === 'string' ? done : t}`);
  // After a click the card locks and the chat continues on its own with a short follow-up.
  const finish = async (note, followUp) => {
    await markAction(mi, ai, note);
    setBusy(null);
    renderChat();
    if (followUp) sendChat(followUp);
  };

  if (a.type === 'ask') {
    card.append(h('div', { class: 'q' }, a.question || ''),
      h('div', { class: 'row wrap' }, (a.options || []).map((o) => btn(o, done === o ? 'primary small' : 'ghost small', () => finish(o, o)))));
  } else if (a.type === 'suggest_skills') {
    const items = (a.skills || []).map((id) => ({ id, f: findSkill(id) }));
    const known = items.filter((i) => i.f).map((i) => i.f.s.id);
    const needsWork = items.some((i) => i.f && !i.f.s.installed);
    card.append(h('div', { class: 'q' }, '🧩 Skills sugeridas'), a.reason && h('div', { class: 'muted tiny' }, a.reason),
      h('div', { class: 'skill-chips' }, items.map(({ id, f }) => {
        if (!f) return h('span', { class: 'badge no', title: 'no está en el catálogo' }, `${id} · desconocida`);
        const [st, cls] = skillStatus(f);
        return h('span', { class: `badge ${cls}`, title: f.r.repo }, `${f.s.labelEs || f.s.name} · ${st}`);
      })),
      doneNote('hecho') || h('div', { class: 'row wrap' },
        btn(needsWork ? '⇣ Instalar y usar' : '✔ Usar en el pipeline', 'primary small', async () => {
          const names = await installAndUse(known, true);
          await finish('instaladas y añadidas al pipeline', `Listo: ${names.join(', ')} ya están instaladas y en el pipeline del proyecto. Sigamos.`);
        }),
        needsWork && btn('Sólo añadir al pipeline', 'ghost small', async () => {
          const names = await installAndUse(known, false);
          await finish('añadidas al pipeline', `Añadí al pipeline (sin instalarlas en Claude Code): ${names.join(', ')}. Sigamos.`);
        }),
        btn('No, gracias', 'ghost small', () => finish('descartadas', 'Prefiero no usar esas skills. Sugiéreme otra opción o sigamos sin ellas.'))));
  } else if (a.type === 'suggest_repo') {
    const r = state.skills.find((x) => x.repo === a.repo);
    card.append(h('div', { class: 'q' }, `📦 Repo: ${a.repo}`), a.reason && h('div', { class: 'muted tiny' }, a.reason),
      r?.cloned && !done ? h('div', { class: 'done-note' }, '✓ ya está clonado') : doneNote('clonado') || h('div', { class: 'row' },
        btn('⇣ Clonar repo', 'primary small', async () => {
          const res = await task('skills:cloneRepo', a.repo);
          if (res.status !== 'ok') throw new Error(`no se pudo clonar ${a.repo}`);
          state.skills = await call('skills:list');
          renderPipeline();
          await finish('clonado', `Ya cloné ${a.repo}. ¿Qué skills de ese repo me recomiendas para este reel?`);
        }),
        btn('No', 'ghost small', () => finish('descartado', 'No quiero clonar ese repo, sigamos con lo instalado.'))));
  } else if (a.type === 'script') {
    const lines = Array.isArray(a.script) ? a.script : String(a.script || '').split('\n').filter(Boolean);
    card.append(h('div', { class: 'q' }, `🎬 Guion${a.title ? ': ' + a.title : ''}${a.duration ? ` · ${a.duration}s` : ''}`),
      h('div', { class: 'script' },
        a.hook && h('div', {}, h('span', { class: 'tag' }, 'HOOK'), a.hook),
        ...lines.map((l) => h('div', {}, l)),
        a.cta && h('div', {}, h('span', { class: 'tag' }, 'CTA'), a.cta)),
      doneNote('aplicado al proyecto') || h('div', { class: 'row wrap' },
        btn('✔ Aplicar al proyecto', 'primary small', async () => {
          state.current = await call('chat:applyScript', chat.dir, a);
          renderProject(true);
          loadProjects();
          toast('✔ Guion aplicado y plantilla regenerada');
          await finish('aplicado al proyecto', 'Apliqué el guion al proyecto. ¿Qué skills me recomiendas para animarlo?');
        }),
        btn('✎ Pedir cambios', 'ghost small', () => { const i = $('#chat-input'); i.value = 'Cambia el guion: '; i.focus(); })));
  } else if (a.type === 'generate') {
    const pipe = state.current?.meta.pipeline || [];
    card.append(h('div', { class: 'q' }, `✨ Generar animación · modo ${a.mode || 'enhance'}`),
      a.instructions && h('div', { class: 'muted tiny' }, a.instructions),
      h('div', { class: 'muted tiny' }, `Pipeline: ${pipe.length ? pipe.map((id) => findSkill(id)?.s.name || id).join(', ') : '(vacío)'}`),
      doneNote('generado') || h('div', { class: 'row' },
        btn('✨ Generar ahora', 'primary small', async () => {
          const r = await task('run:generate', chat.dir, { mode: a.mode || 'enhance', instructions: a.instructions || '' });
          if (r.status !== 'ok') throw new Error('la generación no terminó bien (mira el registro)');
          await refresh();
          loadFrame();
          await finish('generado', 'Ya generé la animación y la estoy viendo en la vista previa. ¿Qué ajustes propones?');
        })));
  }
  return card;
}

// ── boot ──
(async () => {
  try {
    state.info = await call('app:info');
    fillSelect($('#new-preset'), presetEntries(), 'reels');
    fillSelect($('#new-theme'), themeEntries(), 'noche');
    const MODE_LABELS = { enhance: 'Mejorar animación (mantiene el texto)', rebuild: 'Reconstruir desde cero con el pipeline', captions: 'Añadir subtítulos karaoke', custom: 'Instrucción libre…' };
    fillSelect($('#gen-mode'), state.info.modes.map((m) => [m, MODE_LABELS[m] || m]));
    const exp = $('#export-btns');
    exp.replaceChildren(...Object.entries(state.info.exports).map(([k, label]) =>
      h('button', { class: 'ghost small', onclick: async () => { await task('run:ffmpeg', dir(), 'export', { platform: k }); refresh(); } }, label)));
    $('#paths').textContent = `Proyectos: ${state.info.projectsDir}`;
    if (!state.info.hooksFile) logLine('ℹ Base de hooks no encontrada: clona los repos en Skills.');
    state.skills = await call('skills:list');
    await loadProjects();
    logLine(`ReelForge listo · ${state.projects.length} proyectos · ${state.skills.reduce((n, r) => n + r.skills.length, 0)} skills en catálogo`, 'ok');
    if (state.projects.length) openProject(state.projects[0].dir);
  } catch (e) { fail(e); }
})();
