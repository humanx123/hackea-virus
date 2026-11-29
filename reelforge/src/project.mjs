import { mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PROJECTS_DIR, PRESETS, GSAP_FILE } from './config.mjs';

export const THEMES = {
  noche: { ground: '#0b0b10', ink: '#f5f3ee', accent: '#ff4d2e', font: '"Inter", "Segoe UI", sans-serif' },
  papel: { ground: '#f1ece1', ink: '#1b1a17', accent: '#2f5bff', font: 'Georgia, "Times New Roman", serif' },
  neon: { ground: '#050014', ink: '#e9fffb', accent: '#00ffa3', font: '"Arial Black", Impact, sans-serif' },
};

export function slugify(text) {
  const s = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || 'reel';
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function splitScript(script) {
  return script
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((l) => l.trim())
    .filter(Boolean);
}

// Hook / body / CTA timing: hook 3s, CTA 2.5s, body gets the rest split evenly per line.
export function buildTimeline({ duration, lines }) {
  const hook = { start: 0, duration: 3 };
  const cta = { start: Math.max(duration - 2.5, 3.5), duration: 2.5 };
  const bodyStart = hook.duration;
  const bodyLen = Math.max(cta.start - bodyStart, 0.5);
  const per = bodyLen / Math.max(lines.length, 1);
  const body = lines.map((text, i) => ({ text, start: round(bodyStart + i * per), duration: round(per) }));
  return { hook, body, cta };
}

const round = (n) => Math.round(n * 1000) / 1000;

export function renderIndexHtml(meta) {
  const preset = PRESETS[meta.preset] ?? PRESETS.reels;
  const theme = THEMES[meta.theme] ?? THEMES.noche;
  const lines = splitScript(meta.script || '');
  const t = buildTimeline({ duration: meta.duration, lines });
  const bodyClips = t.body
    .map(
      (b, i) =>
        `      <p id="line-${i}" data-hf-id="line-${i}" class="clip line" data-start="${b.start}" data-duration="${b.duration}" data-track-index="1">${esc(b.text)}</p>`,
    )
    .join('\n');
  const bodyTweens = t.body
    .map(
      (b, i) =>
        `      tl.fromTo("#line-${i}", { opacity: 0, y: 60, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.45, ease: "power3.out" }, ${b.start});`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="${esc(meta.lang || 'es')}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${preset.width}, height=${preset.height}" />
    <title>${esc(meta.title)}</title>
    <script src="assets/gsap.min.js"></script>
    <style>
      :root {
        --ground: ${theme.ground};
        --ink: ${theme.ink};
        --accent: ${theme.accent};
        --font-display: ${theme.font};
      }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: ${preset.width}px; height: ${preset.height}px; overflow: hidden; background: var(--ground); }
      #root { position: relative; width: 100%; height: 100%; font-family: var(--font-display); color: var(--ink); }
      .scene { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 0 90px; text-align: center; }
      #hook-text { font-size: ${Math.round(preset.width / 11)}px; font-weight: 800; line-height: 1.05; letter-spacing: -0.03em; }
      #hook-bar { width: 0; height: 14px; margin-top: 48px; background: var(--accent); border-radius: 7px; }
      .line { position: absolute; left: 90px; right: 90px; top: 50%; transform: translateY(-50%); font-size: ${Math.round(preset.width / 16)}px; font-weight: 700; line-height: 1.15; text-align: center; }
      #cta-text { font-size: ${Math.round(preset.width / 13)}px; font-weight: 800; }
      #cta-pill { margin-top: 40px; padding: 22px 54px; border-radius: 999px; background: var(--accent); color: var(--ground); font-size: ${Math.round(preset.width / 24)}px; font-weight: 800; }
      #progress { position: absolute; left: 0; bottom: 0; height: 10px; width: 100%; background: var(--accent); transform-origin: left center; }
    </style>
  </head>
  <body>
    <div id="root" data-hf-id="root" data-composition-id="main" data-start="0" data-duration="${meta.duration}" data-width="${preset.width}" data-height="${preset.height}">
      <section id="hook" data-hf-id="hook" class="clip scene" data-start="${t.hook.start}" data-duration="${t.hook.duration}" data-track-index="0">
        <h1 id="hook-text" data-hf-id="hook-text">${esc(meta.hook || meta.title)}</h1>
        <div id="hook-bar" data-hf-id="hook-bar"></div>
      </section>
${bodyClips}
      <section id="cta" data-hf-id="cta" class="clip scene" data-start="${t.cta.start}" data-duration="${t.cta.duration}" data-track-index="2">
        <h2 id="cta-text" data-hf-id="cta-text">${esc(meta.cta || 'Síguenos para más')}</h2>
        <div id="cta-pill" data-hf-id="cta-pill">${esc(meta.handle || '@tucuenta')}</div>
      </section>
      <div id="progress" data-hf-id="progress" class="clip" data-start="0" data-duration="${meta.duration}" data-track-index="3"></div>
    </div>
    <script>
      window.__timelines = window.__timelines || {};
      const tl = gsap.timeline({ paused: true });
      tl.fromTo("#hook-text", { opacity: 0, y: 80, filter: "blur(10px)" }, { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.5, ease: "power4.out" }, 0);
      tl.fromTo("#hook-bar", { width: 0 }, { width: 360, duration: 0.6, ease: "power2.inOut" }, 0.35);
${bodyTweens}
      tl.fromTo("#cta-text", { opacity: 0, scale: 0.85 }, { opacity: 1, scale: 1, duration: 0.4, ease: "back.out(2)" }, ${t.cta.start});
      tl.fromTo("#cta-pill", { opacity: 0, y: 40 }, { opacity: 1, y: 0, duration: 0.4, ease: "power3.out" }, ${round(t.cta.start + 0.2)});
      tl.fromTo("#progress", { scaleX: 0 }, { scaleX: 1, duration: ${meta.duration}, ease: "none" }, 0);
      window.__timelines["main"] = tl;
      tl.seek(0);
    </script>
  </body>
</html>
`;
}

const HF_JSON = {
  $schema: 'https://hyperframes.heygen.com/schema/hyperframes.json',
  registry: 'https://raw.githubusercontent.com/heygen-com/hyperframes/main/registry',
  paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' },
  media: { autoProxy: true },
};

export function defaultMeta(partial = {}) {
  const preset = PRESETS[partial.preset] ? partial.preset : 'reels';
  return {
    title: 'Mi reel',
    hook: '',
    script: '',
    cta: 'Síguenos para más',
    handle: '@tucuenta',
    preset,
    theme: 'noche',
    duration: 15,
    lang: 'es',
    pipeline: [],
    music: null,
    captions: null,
    createdAt: new Date().toISOString(),
    ...partial,
  };
}

export function createProject(partial, { root = PROJECTS_DIR } = {}) {
  const meta = defaultMeta(partial);
  meta.duration = Math.min(Math.max(Number(meta.duration) || 15, 6), PRESETS[meta.preset].maxSeconds);
  let slug = slugify(meta.title);
  let dir = join(root, slug);
  for (let n = 2; existsSync(dir); n++) dir = join(root, `${slug}-${n}`);
  meta.slug = dir.split(/[\\/]/).pop();
  mkdirSync(join(dir, 'assets'), { recursive: true });
  mkdirSync(join(dir, 'compositions'), { recursive: true });
  mkdirSync(join(dir, 'renders'), { recursive: true });
  copyFileSync(GSAP_FILE, join(dir, 'assets', 'gsap.min.js'));
  writeFileSync(join(dir, 'hyperframes.json'), JSON.stringify(HF_JSON, null, 2) + '\n');
  writeProject(dir, meta);
  regenerateIndex(dir, meta);
  writeFileSync(join(dir, 'CLAUDE.md'), CLAUDE_MD);
  return { dir, meta };
}

export function writeProject(dir, meta) {
  writeFileSync(join(dir, 'reelforge.json'), JSON.stringify(meta, null, 2) + '\n');
}

// Re-renders the scaffold from reelforge.json. Only safe while the user has not hand-edited index.html.
export function regenerateIndex(dir, meta) {
  writeFileSync(join(dir, 'index.html'), renderIndexHtml(meta));
}

export function readProject(dir) {
  return JSON.parse(readFileSync(join(dir, 'reelforge.json'), 'utf8'));
}

export function listProjects(root = PROJECTS_DIR) {
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .map((name) => join(root, name))
    .filter((d) => existsSync(join(d, 'reelforge.json')))
    .map((dir) => ({ dir, meta: readProject(dir), mtime: statSync(join(dir, 'reelforge.json')).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
}

export function listRenders(dir) {
  const r = join(dir, 'renders');
  if (!existsSync(r)) return [];
  return readdirSync(r).filter((f) => /\.(mp4|webm|mov|gif|png|jpg)$/i.test(f)).map((f) => join(r, f));
}

const srtTime = (s) => {
  const ms = Math.round(s * 1000);
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};

// Uses the scaffold's own timeline, so burned-in subtitles line up with the template.
export function buildSrt(meta) {
  const duration = Number(meta.duration) || 15;
  const { hook, body, cta } = buildTimeline({ duration, lines: splitScript(meta.script || '') });
  const cues = [meta.hook && { ...hook, text: meta.hook }, ...body, meta.cta && { ...cta, text: meta.cta }].filter(Boolean);
  return cues.map((c, i) => `${i + 1}\n${srtTime(c.start)} --> ${srtTime(c.start + c.duration)}\n${c.text}\n`).join('\n');
}

const CLAUDE_MD = `# Proyecto ReelForge (HyperFrames)

Composición vertical HTML + GSAP que HyperFrames renderiza a MP4.

Reglas:
- index.html es la composición raíz (\`data-composition-id="main"\`). Cada elemento animado lleva \`class="clip"\`, \`data-start\`, \`data-duration\`, \`data-track-index\` y un \`data-hf-id\` único.
- Animaciones sólo en la timeline pausada \`window.__timelines["main"]\` con \`fromTo\`. Nada de \`setTimeout\`, \`requestAnimationFrame\` ni \`.play()\`.
- GSAP se carga desde \`assets/gsap.min.js\` (sin CDN). Los medios van en \`assets/\`.
- Video: \`<video muted playsinline>\`; con sonido propio añade \`data-has-audio="true"\`. Música/voz: \`<audio data-volume="0.5">\`.
- Las sub-composiciones van en \`compositions/*.html\` como \`<template>\` y se montan con \`data-composition-src\`.
- Verifica con \`hyperframes lint\` y \`hyperframes check\` antes de terminar.
- reelforge.json guarda título, hook, guion, preset y pipeline de skills: mantenlo al día si cambias el texto.
`;
