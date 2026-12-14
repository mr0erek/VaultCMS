import {
  cleanAppearance, colorLabels, contrastChecks, decodeTheme, effectiveTheme,
  fontRoles, fonts, themeColors, themes
} from './appearance.js';
import { icon } from './icons.js';
import { esc } from './text.js';

const preferenceKey = 'portfolio-reader-preferences-v1';
const sliders = {
  size:{label:'Text size',min:13,max:24,step:1,unit:' px'},
  lineHeight:{label:'Line height',min:1.3,max:2.1,step:.05,unit:''},
  width:{label:'Reading width',min:45,max:105,step:1,unit:' ch'}
};
const fontLabels = {headingFont:'Headings',bodyFont:'Prose',codeFont:'Code'};
const presets = ['site','system',...Object.keys(themes)];
const labelFor = preset => preset==='site'?'Site default':preset==='system'?'Follow system':themes[preset].label;

function preferences(raw) {
  const clean={};
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) return clean;
  if (presets.includes(raw.theme) && raw.theme!=='site') clean.theme=raw.theme;
  const normalized=cleanAppearance(raw);
  for (const [font,allowed] of Object.entries(fontRoles)) if(allowed.includes(raw[font])) clean[font]=raw[font];
  for (const name of Object.keys(sliders)) if(typeof raw[name]==='number'&&Number.isFinite(raw[name])) clean[name]=normalized[name];
  if (typeof raw.motion==='boolean') clean.motion=raw.motion;
  if (typeof raw.glow==='boolean') clean.glow=raw.glow;
  if (Object.keys(normalized.colors).length) clean.colors=normalized.colors;
  return clean;
}

function combine(defaults, override) {
  return cleanAppearance({...defaults,...override,
    colors:{...(override.theme?{}:defaults.colors),...override.colors}
  });
}

function renderSettings(current, dark, defaults) {
  const swatches = preset => {
    const look=preset==='site'?defaults:cleanAppearance({theme:preset});
    const colors=themeColors(look,dark);
    return `<span class="preset-swatches" aria-hidden="true">${[colors.bg,colors.surface,colors.accent]
      .map(color=>`<i style="background:${esc(color)}"></i>`).join('')}</span>`;
  };
  return `<form class="reader-settings-form">
    <header class="dialog-head">
      <h2 id="reader-settings-title">Reading settings</h2>
      <button type="button" class="btn icon-btn" data-preference-action="cancel" aria-label="Close reading settings">${icon('close',17)}</button>
    </header>
    <div class="reader-settings-content">
      <fieldset class="reader-fieldset">
        <legend>Theme</legend>
        <div class="preset-list">${presets.map(preset=>`<label class="reader-preset">
          <input type="radio" name="theme" value="${preset}" ${preset===(current.theme??'site')?'checked':''}>
          ${swatches(preset)}<span>${labelFor(preset)}</span>
        </label>`).join('')}</div>
      </fieldset>
      <fieldset class="reader-fieldset">
        <legend>Typography</legend>
        <div class="reader-fonts">${Object.entries(fontRoles).map(([role,options])=>`<label>${fontLabels[role]}
          <select class="field" name="${role}">
            <option value="">Site default</option>
            ${options.map(id=>`<option value="${id}">${fonts[id].label}</option>`).join('')}
          </select></label>`).join('')}</div>
        <div class="reader-sliders">${Object.entries(sliders).map(([key,{label,min,max,step}])=>`<label>
          <span>${label}<output for="reader-${key}" data-output="${key}"></output></span>
          <input id="reader-${key}" aria-label="${label}" type="range" name="${key}" min="${min}" max="${max}" step="${step}">
        </label>`).join('')}</div>
      </fieldset>
      <label class="reader-motion">Motion
        <select class="field" name="motion">
          <option value="">Site default</option><option value="on">On</option><option value="off">Reduced</option>
        </select>
      </label>
      <section class="reader-style-sample" aria-label="Theme preview">
        <h3>Research note</h3>
        <p>Compare the <span class="reader-sample-link">observed result</span> with the expected response.</p>
        <pre><code><span class="hljs-keyword">const</span> status = <span class="hljs-string">"verified"</span>;</code></pre>
      </section>
      <details class="reader-palette">
        <summary>Customize colors</summary>
        <div class="reader-colors">${Object.entries(colorLabels).map(([key,label])=>`<label>
          <input type="color" data-color="${key}"><span>${label}</span></label>`).join('')}</div>
        <div class="button-row">
          <button class="btn" type="button" data-preference-action="clear-colors">Clear color overrides</button>
        </div>
      </details>
      <p class="reader-contrast" role="status"></p>
      <div class="button-row reader-theme-files">
        <button class="btn" type="button" data-preference-action="import">${icon('upload',15)} Import theme</button>
        <button class="btn" type="button" data-preference-action="export">${icon('download',15)} Export theme</button>
        <input type="file" id="reader-theme-file" accept=".json,application/json" hidden>
      </div>
      <p class="reader-theme-status" role="status">Preferences apply to this browser.</p>
    </div>
    <footer class="reader-settings-footer">
      <button type="button" class="btn ghost" data-preference-action="reset">Reset to site default</button>
      <button type="submit" class="btn primary">Apply settings</button>
    </footer>
  </form>`;
}

export function setupReaderSettings(dialog, defaults, applyLook, download, announce) {
  let saved = {};
  let draft;
  let opener;
  const scheme=matchMedia('(prefers-color-scheme: dark)');
  let alternate;
  let resetting=false;
  function readSettings(json) {
    let stored;
    try { stored=JSON.parse(json); } catch { /* Ignore invalid settings. */ }
    saved=preferences(stored);
    alternate=stored?.alternate?preferences(stored.alternate):null;
  }
  try { readSettings(localStorage.getItem(preferenceKey)); } catch { /* Storage is optional. */ }
  const look=()=>combine(defaults,draft??saved);
  const apply=()=>applyLook(look(),scheme.matches);

  function update() {
    apply();
    if (!dialog.open) return;
    const form=dialog.querySelector('form');
    const active=look();
    const colors=themeColors(active,scheme.matches);
    form.elements.theme.value=draft.theme??'site';
    form.elements.motion.value=draft.motion===undefined?'':draft.motion?'on':'off';
    for (const name of Object.keys(fontRoles)) form.elements[name].value=draft[name]??'';
    for (const [key,{unit}] of Object.entries(sliders)) {
      form.elements[key].value=active[key];
      form.querySelector(`[data-output="${key}"]`).textContent=active[key]+unit;
    }
    for (const input of form.querySelectorAll('[data-color]')) input.value=colors[input.dataset.color];
    const warnings=contrastChecks(active,scheme.matches).filter(check=>check.ratio<check.minimum);
    const status=form.querySelector('.reader-contrast');
    status.dataset.warning=String(!!warnings.length);
    status.textContent=warnings.length
      ? 'Low contrast: '+warnings.map(({label,ratio,minimum})=>`${label} (${ratio.toFixed(1)}:1; target ${minimum}:1)`).join(', ')+'.'
      : 'Checked text, focus, Canvas and scrollbar colors meet the contrast targets.';
  }

  function open(trigger) {
    if (dialog.open) return;
    opener=trigger;
    resetting=false;
    draft=structuredClone(saved);
    dialog.innerHTML=renderSettings(draft,scheme.matches,defaults);
    dialog.showModal();
    update();
    dialog.querySelector('input:checked')?.focus({preventScroll:true});
  }

  dialog.addEventListener('input',event=>{
    if (!draft || event.target.type==='file') return;
    const {name,value,dataset}=event.target;
    if (name==='theme') {
      if (value==='site') delete draft.theme;
      else draft.theme=value;
      delete draft.colors;
    } else if (dataset.color) draft.colors={...draft.colors,[dataset.color]:value};
    else if (Object.hasOwn(sliders,name)) draft[name]=Number(value);
    else if (value==='') delete draft[name];
    else if (name==='motion') draft.motion=value==='on';
    else if (Object.hasOwn(fontRoles,name)) draft[name]=value;
    update();
  });
  function close() {
    draft=undefined;
    apply();
    dialog.close();
  }

  dialog.addEventListener('cancel',event=>{
    event.preventDefault();
    close();
  });
  dialog.addEventListener('click',event=>{
    if (!draft) return;
    const action=event.target.closest('[data-preference-action]')?.dataset.preferenceAction;
    if (action==='cancel') close();
    if (action==='import') dialog.querySelector('input[type=file]').click();
    if (action==='export') {
      download('vault-theme.json',JSON.stringify({format:'portfolio-theme',version:1,appearance:look()},null,2)+'\n','application/json');
    }
    if (action==='clear-colors') { delete draft.colors; update(); }
    if (action==='reset') { resetting=true; draft={}; update(); }
  });
  dialog.addEventListener('change',async event=>{
    if (event.target.type!=='file') return;
    const form=event.target.form;
    const file=event.target.files[0];
    event.target.value='';
    if (!file) return;
    const status=form.querySelector('.reader-theme-status');
    try {
      if (file.size>64*1024) throw Error('Choose a theme JSON file under 64 KB.');
      const next=preferences(decodeTheme(JSON.parse(await file.text())));
      if (!dialog.open || !form.isConnected) return;
      draft=next;
      update();
      status.textContent='Theme loaded. Apply settings to keep it.';
    } catch (error) {
      status.textContent=error instanceof SyntaxError?'The theme file is not valid JSON.':error.message;
    }
  });
  function save(value) {
    saved=preferences(value);
    try {
      const stored=alternate?{...saved,alternate}:saved;
      if (Object.keys(stored).length) localStorage.setItem(preferenceKey,JSON.stringify(stored));
      else localStorage.removeItem(preferenceKey);
    } catch { announce('Settings applied for this visit. Browser storage is unavailable.'); }
  }
  // Switch colors only. Reading size, font choices and motion are shared.
  const palette=({theme,colors})=>preferences({theme,colors});
  const mode=value=>themes[effectiveTheme(combine(defaults,value),scheme.matches)].scheme;
  function rememberPalette(next) {
    if(mode(next)!==mode(saved)) alternate=palette(saved);
  }
  function toggleScheme(){
    const target=mode(saved)==='dark'?'light':'dark';
    const other=alternate&&mode(alternate)===target?palette(alternate):
      mode({})===target?{}:{theme:target==='light'?'daylight':'dusk'};
    const {theme,colors,...layout}=saved;
    rememberPalette(other);
    save({...layout,...other});
    apply();
  }
  dialog.addEventListener('submit',event=>{
    event.preventDefault();
    if(resetting) alternate=null;
    else rememberPalette(draft);
    save(draft);
    close();
  });
  dialog.addEventListener('close',()=>{
    if(dialog.open) return;
    draft=undefined;
    apply();
    opener?.focus({preventScroll:true});
    opener=null;
  });
  scheme.addEventListener('change',update);
  window.addEventListener('storage',event=>{
    if (event.key!==preferenceKey&&event.key!==null) return;
    readSettings(event.newValue);
    if (!dialog.open) apply();
  });
  apply();
  return {open,look,toggleScheme};
}
