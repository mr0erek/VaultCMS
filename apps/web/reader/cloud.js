import { asset, endpoint, privateView } from './endpoint.js';
import { cleanSiteConfig } from './site-profile.js';
import { cleanBoard } from './canvas-data.js';
import { publishWalkthroughs } from './canvas-walkthrough.js';
import { publishGraphRelations } from './graph-lessons.js';
import { fileIndex } from './files-workspace.js';
import { fileHref, noteUrl, withoutMarkdown } from './obsidian-paths.js';
import { renderMarkdown } from './markdown.js';
import { Lexer } from './vendor/marked.js';

const filename = path => path.split('/').at(-1);
const issues = [];
const branding = new Set();

function noteFromSnapshot({ id, path, text, properties = {} }) {
  const title = properties.title || Lexer.lex(text).find(token => token.type === 'heading' && token.depth === 1)?.text
    || withoutMarkdown(filename(path));
  const tags = properties.tags ?? [];
  const inline = text.matchAll(/(?:^|\s)#([\p{L}\p{N}_/-]+)/gu);
  return {
    id, path, title, body: text, folder: path.split('/').slice(0, -1).join('/') || 'Notes',
    tags: [...new Set([...tags.map(tag => tag.replace(/^#/, '')), ...Array.from(inline, m => m[1])])].slice(0, 100),
    aliases: properties.aliases ?? [], summary: properties.summary ?? '', date: properties.date ?? '', properties,
  };
}

function navigation(state, design, projects) {
  const page = (label, icon, href) => ({ label, icon, href });
  const nav = [page('Home', 'home', '#portfolio'), page('Notes', 'file', '#notes')];
  if (state.boards.length) nav.push(page('Canvas', 'board', '#canvas'));
  if (design.graph !== false) nav.push(page('Graph view', 'network', '#graph'));
  nav.push(page('Files', 'folderOpen', '#files'), page('Bookmarks', 'bookmark', '#bookmarks'));
  if (design.navigation) {
    const ordered = design.navigation.map(key => nav.find(item => item.href === '#' + key)).filter(Boolean);
    nav.splice(0, nav.length, ...ordered);
  }
  if (design.folders !== false) {
    const { folders, files } = fileIndex(state);
    function children(path, depth = 0) {
      if (depth >= 30) return [];
      const branch = folders.get(path);
      return [
        ...branch.folders.map(folder => ({
          ...page(filename(folder), 'folder', fileHref(folder)), children: children(folder, depth + 1),
        })),
        ...branch.files.map(file => {
          const { kind, item } = files.get(file);
          if (kind === 'note') return page(item.title, 'file', noteUrl(item));
          if (kind === 'canvas') return page(item.title, 'board', `#canvas/${encodeURIComponent(item.id)}`);
          return page(filename(file), 'file', fileHref(file));
        }),
      ];
    }
    nav.push({ label: 'Vault folders', items: children('') });
  }
  const explore = [];
  if (state.notes.some(n => n.properties.writeup)) explore.push(page('Example library', 'layers', '#writeups'));
  if (projects.length) explore.push(page('Projects', 'projects', '#projects'));
  if (design.about !== false) explore.push(page('About', 'info', '#about'));
  if (explore.length) nav.push({ label: 'Explore', items: explore });
  return nav;
}

function siteConfig({ title, theme, design = {}, media = [] }, state) {
  const sections = ['hero', 'notes'];
  if (design.graph !== false) sections.push('graph');
  if (state.boards.length) sections.push('canvas');
  if (design.diffNote) sections.push('diff');
  if (state.graphRelations.length) sections.push('paths');
  const visibleSections = design.sections?.filter(kind => kind === 'search' || sections.includes(kind)) ?? sections;
  const projects = state.notes.filter(note => note.properties.project).map(note => ({
    id: note.id, title: note.title, summary: note.summary, tags: note.tags, note: note.id,
    sections: [['Overview', note.properties.project]],
  }));
  const forest = theme === 'forest';
  const colors = forest ? { bg: '#0a1b19', rail: '#102722', surface: '#18312b', text: '#e7fff3', accent: '#78e0b7' } : {};
  Object.assign(colors, design.palette);
  if (design.accent) colors.accent = design.accent;
  const config = cleanSiteConfig({
    profile: {
      title, name: design.name || title, headline: design.headline || title, intro: design.intro || '', role: design.role || '',
      description: design.description || design.intro || title, bio: design.bio || design.intro || '', favicon: './assets/fold.svg',
      hero: design.cover === false ? '' : './assets/alpine-dusk.webp',
    },
    appearance: { theme: forest ? 'midnight' : theme, colors, size: design.size ?? 17,
      bodyFont: design.font ?? 'inter', lineHeight: 1.72, width: 74 },
    projects,
    layout: {
      version: 1, nav: navigation(state, design, projects), header: [], footerLinks: [], footer: design.footer || 'Published with VaultCMS',
      redirect: design.homeNote ? `#notes/${design.homeNote}` : '', sections: (visibleSections.length ? visibleSections : ['notes']).map(kind => ({ kind })),
      tags: design.tags !== false, diagrams: true, showGraph: design.graph !== false, diffNote: design.diffNote,
    },
  });
  // Build branding URLs only from validated files in this snapshot. The
  // desktop profile parser deliberately rejects arbitrary remote image URLs.
  for (const [key, id] of [['hero', design.coverId], ['logo', design.logoId]]) {
    const file = media.find(file => file.id === id && file.mime.startsWith('image/'));
    if (!file) continue;
    const image = asset(file);
    branding.add(image.path);
    config.profile[key] = image.url;
    if (key === 'logo') config.profile.favicon = image.url;
  }
  return config;
}

export async function loadSnapshot() {
  const fail = message => {
    document.querySelector('#boot-title').textContent = message;
    throw Error(message);
  };
  if (!endpoint) fail('Invalid site link.');
  const response = await fetch(endpoint, {
    credentials: privateView ? 'same-origin' : 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) fail(privateView ? 'Sign in and rebuild this preview in Site Studio.' : 'This site is not published.');
  const site = await response.json();
  const state = {
    version: 1, notes: site.notes.map(noteFromSnapshot), assets: (site.media ?? []).map(asset),
    boards: [], bases: [], graphRelations: [],
  };
  const guides = {};
  for (const { path, text } of site.resources ?? []) {
    if (/\.base$/i.test(path)) {
      state.bases.push({ path, text });
      continue;
    }
    const board = { ...cleanBoard(JSON.parse(text)), path, id: path, title: filename(path).replace(/\.canvas$/i, '') };
    state.boards.push(board);
    if (!site.design?.walkthrough) continue;
    const cards = board.nodes.filter(node => node.type !== 'group').slice(0, 60);
    if (cards.length) guides[path] = { walkthrough: cards.map((node, index) => {
      const incoming = board.edges.find(edge => edge.toNode === node.id && edge.lessonBranch);
      const edge = incoming ?? board.edges.find(edge => edge.fromNode === node.id && edge.toNode === cards[index + 1]?.id);
      const branches = board.edges.filter(edge => edge.fromNode === node.id && edge.lessonBranch)
        .map(edge => ({ label: edge.lessonBranch, step: `step-${cards.findIndex(card => card.id === edge.toNode) + 1}` }));
      const title = node.lessonTitle || (node.file ? filename(node.file).slice(0, 100) : `Card ${index + 1}`);
      return {
        id: `step-${index + 1}`, node: node.id, title,
        description: node.lessonDescription || node.text?.trim().slice(0, 1500) || node.file || node.url?.slice(0, 1500) || 'View card',
        ...(branches.length && { branches }),
        ...(node.lessonQuestion && { check: { question: node.lessonQuestion, answer: node.lessonAnswer } }),
        evidence: node.file ? [{ file: node.file, label: title }] : [],
        ...(edge && { trace: { edge: edge.id, caption: edge.label?.trim().slice(0, 360) || 'Follow the connection' } }),
      };
    }) };
  }
  publishWalkthroughs(state, guides, message => issues.push(message));
  publishGraphRelations(state, message => issues.push(message));
  return { defaults: siteConfig(site, state), allContent: state };
}

// Run the original Markdown resolver against the actual selection, inside
// the authenticated preview only. The live site never receives the report.
export async function reportPreview(state) {
  if (!privateView || parent === window) return;
  const used = new Set(branding);
  const connected = new Set();
  const seen = new Set();
  const duplicates = [];
  for (const board of state.boards) {
    for (const node of board.nodes) used.add(node.file || node.background);
  }
  for (const relation of state.graphRelations) {
    connected.add(relation.source);
    connected.add(relation.target);
  }
  for (const [index, note] of state.notes.entries()) {
    if (index % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    const body = note.body.trim();
    if (body && seen.has(body)) duplicates.push(note.path);
    seen.add(body);
    renderMarkdown(note.body, state.notes, note, {
      ...state, metadataOnly: true, graphOnly: true,
      trace({ kind, key, item }) {
        if (kind === 'route') return;
        if (!item) {
          if (issues.length < 100) issues.push(`${note.path} → ${key.slice(0, 200)}`);
        } else if (kind === 'note' && item.id !== note.id) {
          connected.add(note.id);
          connected.add(item.id);
        } else if (kind === 'file') used.add(item.path);
      },
    });
  }
  parent.postMessage({
    type: 'vaultcms-preview', query: location.search, issues, duplicates,
    orphans: state.notes.filter(note => !connected.has(note.id)).map(note => note.path),
    unused: state.assets.filter(file => !used.has(file.path)).map(file => file.path),
  }, location.origin);
}
