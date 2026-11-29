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
  for (const k of kids.flat()) if (k != null) el.append(k instanceof Node ? k : String(k));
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

$$('.tabs button').forEach((b) => (b.onclick = () => {
  $$('.tabs button').forEach((x) => x.classList.toggle('active', x === b));
  $$('.tab').forEach((t) => t.classList.toggle('hidden', t.id !== `tab-${b.dataset.tab}`));
}));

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
