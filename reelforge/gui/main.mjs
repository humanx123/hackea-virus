import { app, BrowserWindow, ipcMain, protocol, net, dialog, shell, Menu } from 'electron';
import { existsSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, resolve, sep, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const GUI_DIR = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = join(GUI_DIR, '..');

// Children that reuse process.execPath (electron.exe here) get ELECTRON_RUN_AS_NODE from
// src/run.mjs. It must never be set on process.env: Chromium's own GPU/network helpers are
// spawned from the same exe and would boot as Node and crash.
// Dev checkouts keep the skill repos in ./vendor; prefer it when the user-level clone is absent.
if (!process.env.REELFORGE_REPOS && !existsSync(join(homedir(), '.reelforge', 'repos')) && existsSync(join(APP_ROOT, 'vendor'))) {
  process.env.REELFORGE_REPOS = join(APP_ROOT, 'vendor');
}

// src/ reads env at import time, so it has to load after the overrides above.
const { PROJECTS_DIR, PRESETS, REPOS_DIR, loadCatalog } = await import('../src/config.mjs');
const P = await import('../src/project.mjs');
const { HOOKS_FILE, loadHooks, placeholders, fillHook } = await import('../src/hooks.mjs');
const { hfArgs } = await import('../src/render.mjs');
const { MODES, generate } = await import('../src/generate.mjs');
const S = await import('../src/skills.mjs');
const ff = await import('../src/ffmpeg.mjs');
const { runStreaming } = await import('../src/run.mjs');
const { runDoctor } = await import('../src/doctor.mjs');
const { HF_BIN } = await import('../src/config.mjs');

protocol.registerSchemesAsPrivileged([
  { scheme: 'rf', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

// rf://app/ui/*         → gui/ files
// rf://app/proj/<slug>/* → project files under PROJECTS_DIR
// One origin for both lets the UI reach into the preview iframe and drive its GSAP timeline.
function resolveRf(url) {
  const { pathname } = new URL(url);
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const [kind, ...rest] = parts;
  let base;
  if (kind === 'ui') base = GUI_DIR;
  else if (kind === 'proj') base = join(PROJECTS_DIR, rest.shift() || '');
  else return null;
  const file = resolve(base, ...rest);
  if (file !== base && !file.startsWith(base + sep)) return null;
  return file;
}

let win;
const tasks = new Map();
let nextTask = 1;
const send = (ch, payload) => win && !win.isDestroyed() && win.webContents.send(ch, payload);
const catalog = () => S.allSkills(loadCatalog());
const skillById = (id) => catalog().find((s) => s.id === id);

// Every long job is a "task": its output streams to the renderer line by line and it can be aborted.
function startTask(label, fn) {
  const id = nextTask++;
  const ctl = new AbortController();
  tasks.set(id, ctl);
  const log = (line) => send('task:line', { id, line });
  send('task:start', { id, label });
  (async () => {
    let code = 1;
    try {
      code = await fn(log, ctl.signal);
    } catch (e) {
      log(ctl.signal.aborted ? '⚠ cancelado' : `✖ ${e.message}`);
    }
    tasks.delete(id);
    const status = ctl.signal.aborted ? 'cancelled' : code === 0 ? 'ok' : 'error';
    send('task:end', { id, label, code, status });
  })();
  return id;
}

const node = (args, cwd, log, signal) => runStreaming(process.execPath, args, { cwd, onLine: log, signal });
const hf = (cmd, dir, opts, log, signal) => node(hfArgs(cmd, dir, opts), dir, log, signal);
const ffmpegRun = (args, log, signal) =>
  runStreaming('ffmpeg', ['-hide_banner', '-loglevel', 'warning', '-stats', ...args], { onLine: log, signal });

const latestVideo = (dir) =>
  P.listRenders(dir).filter((f) => /\.(mp4|mov|webm)$/i.test(f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];

function projectInfo(dir) {
  const meta = P.readProject(dir);
  const renders = P.listRenders(dir)
    .map((f) => ({ path: f, name: basename(f), size: statSync(f).size, mtime: statSync(f).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  return { dir, slug: basename(dir), meta, renders, latestVideo: latestVideo(dir) || null };
}

const handlers = {
  'app:info': () => ({
    projectsDir: PROJECTS_DIR,
    reposDir: REPOS_DIR,
    hooksFile: existsSync(HOOKS_FILE),
    presets: PRESETS,
    themes: P.THEMES,
    modes: Object.keys(MODES),
    exports: Object.fromEntries(Object.entries(ff.EXPORTS).map(([k, v]) => [k, v.label])),
  }),
  'projects:list': () => P.listProjects(PROJECTS_DIR).map((p) => ({ dir: p.dir, slug: basename(p.dir), meta: p.meta, mtime: p.mtime })),
  'project:create': (partial) => P.createProject(partial, { root: PROJECTS_DIR }).dir,
  'project:get': (dir) => projectInfo(dir),
  'project:save': (dir, patch, regen) => {
    const next = { ...P.readProject(dir), ...patch };
    if (patch.duration != null) next.duration = Math.min(Math.max(Number(next.duration) || 15, 6), PRESETS[next.preset].maxSeconds);
    P.writeProject(dir, next);
    if (regen) P.regenerateIndex(dir, next);
    return projectInfo(dir);
  },
  'hooks:list': () => loadHooks().map((c) => ({ ...c, hooks: c.hooks.map((h) => ({ ...h, placeholders: placeholders(h.formula) })) })),
  'hooks:fill': (formula, values) => fillHook(formula, values),
  'skills:list': () =>
    loadCatalog().map((r) => ({
      repo: r.repo,
      cloned: S.isCloned(r.repo),
      skills: r.skills.map((s) => ({ id: s.id, name: s.name, category: s.category, labelEs: s.labelEs, installed: S.isInstalled(s) })),
    })),
  'skills:describe': (id) => S.skillDescription(skillById(id)),
  'skills:install': (id) => S.installSkill(skillById(id)),
  'skills:uninstall': (id) => (S.uninstallSkill(skillById(id)), true),
  'task:cancel': (id) => (tasks.get(id)?.abort(), true),
  'shell:open': (p) => shell.openPath(p),
  'shell:reveal': (p) => (shell.showItemInFolder(p), true),
  'dialog:file': async (kind) => {
    const filters = kind === 'audio'
      ? [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] }]
      : [{ name: 'Video', extensions: ['mp4', 'mov', 'webm', 'mkv', 'avi'] }];
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters });
    return r.canceled ? null : r.filePaths[0];
  },

  // ── long-running tasks (return a task id) ──
  'run:validate': (dir) =>
    startTask('Validar (lint + check)', async (log, signal) => {
      const a = await hf('lint', dir, {}, log, signal);
      if (a !== 0) return a;
      return hf('check', dir, {}, log, signal);
    }),
  'run:snapshot': (dir) => startTask('Snapshot PNG', (log, signal) => hf('snapshot', dir, {}, log, signal)),
  'run:preview': (dir) => startTask('Vista previa en navegador', (log, signal) => hf('preview', dir, {}, log, signal)),
  'run:stopPreview': (dir) => startTask('Detener vista previa', (log, signal) => node([HF_BIN, 'preview', dir, '--stop'], dir, log, signal)),
  'run:render': (dir, { quality = 'draft', format = 'mp4' } = {}) => {
    const meta = P.readProject(dir);
    return startTask(`Render ${quality} · ${format}`, (log, signal) =>
      hf('render', dir, { name: meta.slug, quality, format, fps: PRESETS[meta.preset]?.fps }, log, signal));
  },
  'run:generate': (dir, { mode = 'enhance', instructions = '' } = {}) => {
    const meta = P.readProject(dir);
    const byId = Object.fromEntries(catalog().map((s) => [s.id, s]));
    const skills = (meta.pipeline || []).map((id) => byId[id]).filter(Boolean);
    return startTask(`Claude · ${mode}${skills.length ? ` · ${skills.length} skills` : ''}`, (log, signal) =>
      generate(dir, meta, skills, { mode, instructions, signal }, log));
  },
  'run:syncSkills': () =>
    startTask('Sincronizar repos de skills', async (log) => {
      const res = await S.syncAll(log);
      const bad = Object.values(res).filter((c) => c !== 0).length;
      log(`${bad ? '⚠' : '✔'} ${Object.keys(res).length - bad}/${Object.keys(res).length} repos listos`);
      return bad ? 1 : 0;
    }),
  'run:doctor': () => startTask('Doctor', (log) => runDoctor(log)),
  'run:ffmpeg': (dir, tool, opts = {}) => {
    const meta = P.readProject(dir);
    const src = latestVideo(dir);
    const out = (name) => join(dir, 'renders', name);
    const labels = { export: `Exportar ${opts.platform}`, subs: 'Subtítulos quemados', thumb: 'Miniatura', music: 'Música de fondo', reframe: 'Reencuadre', trim: 'Recorte' };
    return startTask(labels[tool] || tool, async (log, signal) => {
      if (tool !== 'reframe' && !src) {
        log('✖ No hay ningún video en renders/: renderiza primero.');
        return 1;
      }
      log(`fuente: ${tool === 'reframe' ? opts.input : basename(src)}`);
      switch (tool) {
        case 'export':
          return ffmpegRun(ff.exportArgs(src, out(`${meta.slug}-${opts.platform}.mp4`), opts.platform), log, signal);
        case 'subs': {
          const srt = out(`${meta.slug}.srt`);
          writeFileSync(srt, P.buildSrt(meta));
          return ffmpegRun(ff.subtitleArgs(src, srt, out(`${meta.slug}-subs.mp4`)), log, signal);
        }
        case 'thumb':
          return ffmpegRun(ff.thumbnailArgs(src, out(`${meta.slug}-thumb.jpg`), { at: Number(opts.at) || 1.5 }), log, signal);
        case 'music':
          return ffmpegRun(ff.musicArgs(src, opts.music, out(`${meta.slug}-music.mp4`), { duck: !!opts.duck, duration: meta.duration }), log, signal);
        case 'reframe': {
          const p = PRESETS[meta.preset];
          const dest = join(dir, 'assets', `reframed-${basename(opts.input).replace(/\.[^.]+$/, '')}.mp4`);
          const code = await ffmpegRun(ff.reframeArgs(opts.input, dest, { width: p.width, height: p.height }), log, signal);
          if (code === 0) log(`→ ${dest}`);
          return code;
        }
        case 'trim': {
          const end = Number(opts.end);
          return ffmpegRun(ff.trimArgs(src, out(`${meta.slug}-trim.mp4`), { start: Number(opts.start) || 0, end: Number.isFinite(end) && end > 0 ? end : undefined }), log, signal);
        }
        default:
          log(`✖ herramienta desconocida: ${tool}`);
          return 1;
      }
    });
  },
};

for (const [ch, fn] of Object.entries(handlers)) ipcMain.handle(ch, (_e, ...args) => fn(...args));

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'ReelForge',
    backgroundColor: '#0d0d12',
    autoHideMenuBar: true,
    webPreferences: { preload: join(GUI_DIR, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.loadURL('rf://app/ui/index.html');
  // Links in project content must never navigate the app window itself.
  win.webContents.setWindowOpenHandler(({ url }) => (/^https?:/.test(url) && shell.openExternal(url), { action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => url.startsWith('rf://') || e.preventDefault());
  if (process.env.REELFORGE_SCREENSHOT) {
    win.webContents.once('did-finish-load', () =>
      setTimeout(async () => {
        const img = await win.webContents.capturePage();
        writeFileSync(process.env.REELFORGE_SCREENSHOT, img.toPNG());
      }, 2500));
  }
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  protocol.handle('rf', (req) => {
    const file = resolveRf(req.url);
    if (!file || !existsSync(file) || statSync(file).isDirectory()) return new Response('no encontrado', { status: 404 });
    return net.fetch(pathToFileURL(file).toString(), { headers: req.headers });
  });
  createWindow();
});

app.on('window-all-closed', () => {
  for (const ctl of tasks.values()) ctl.abort();
  app.quit();
});
