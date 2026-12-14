import { icon } from './icons.js';
import { esc } from './text.js';

export const stepHref=(board,step)=>'#canvas/'+encodeURIComponent(board)+(step?'/'+encodeURIComponent(step):'');

function lessonControls(lesson) {
  if(!lesson?.scenarios?.length&&!lesson?.boundaries?.length&&!lesson?.evidenceCards?.length) return '';
  return `<details class="lesson-options"><summary class="btn" aria-label="Scenario and layer" title="Scenario and layer">${icon('sliders',16)}<span>View options</span></summary><div class="guide-lesson-tools">
    ${lesson.scenarios?.length?`<label>Scenario <select class="field" data-lesson-scenario>
      <option value="normal">Default scenario</option>${lesson.scenarios.map(({id,title})=>
        `<option value="${esc(id)}">${esc(title)}</option>`).join('')}</select></label>`:''}
    ${lesson.boundaries?.length||lesson.evidenceCards?.length?`<label>Layer <select class="field" data-lesson-layer>
      <option value="components">Components</option>${lesson.boundaries?.length?'<option value="boundaries">Boundaries</option>':''}
      ${lesson.evidenceCards?.length?'<option value="evidence">Evidence</option>':''}</select></label>`:''}
  </div></details>`;
}

export function guideMarkup(board) {
  if(!board.walkthrough?.length) return '';
  return `<div class="canvas-guide-controls" hidden>
    <div class="guide-current" aria-live="polite">
      <span class="guide-progress"></span><strong class="guide-mobile-title" tabindex="-1"></strong>
    </div>
    <div class="button-row guide-actions">
      <a class="btn" data-guide-move="previous">Previous</a>
      <a class="btn primary" data-guide-move="next">Next</a>
      <button class="btn icon-btn" type="button" data-replay-trace aria-label="Replay connection" title="Replay connection" hidden>${icon('redo',16)}</button>
      <button class="btn guide-open-details" type="button" aria-haspopup="dialog" aria-label="Step details" title="Step details">${icon('panel',15)} Step details</button>
      ${lessonControls(board.lesson)}
      <button class="btn icon-btn" type="button" data-copy-step aria-label="Copy step link" title="Copy step link">${icon('link',16)}</button>
    </div>
    <div class="guide-choices" role="group" aria-label="Choose the next step" hidden></div>
    <p class="guide-reference-summary" hidden></p>
  </div><p class="reader-notice guide-unavailable" role="status" hidden>This walkthrough step is unavailable.</p>`;
}

export function mountCanvasGuide(root,board,{openDetails,copyLink,goTo,updateLesson,previewChoice}) {
  const steps=board.walkthrough??[];
  const compact=matchMedia('(max-width: 930px)');
  const controls=root.querySelector('.canvas-guide-controls');
  const sidebar=root.querySelector('.canvas-guide-sidebar');
  const hint=root.querySelector('.guide-unavailable');
  const start=root.querySelector('[data-guide-mode]');
  if(!controls) return {
    show(id){ if(hint) hint.hidden=!id; },
    active:()=>false,
    snapshot:()=>null,
    cleanup(){}
  };
  const progress=controls.querySelector('.guide-progress');
  const mobileTitle=controls.querySelector('.guide-mobile-title');
  const choices=controls.querySelector('.guide-choices');
  const referenceSummary=controls.querySelector('.guide-reference-summary');
  const moves=Object.fromEntries([...controls.querySelectorAll('[data-guide-move]')].map(el=>[el.dataset.guideMove,el]));
  const byId=new Map(steps.map(step=>[step.id,step]));
  const branchParents=new Map(steps.flatMap(step=>(step.branches??[]).map(branch=>[branch.step,step])));
  const mainSteps=steps.filter(step=>!branchParents.has(step.id));
  const abort=new AbortController();
  let current;
  const scenarioPicker=root.querySelector('[data-lesson-scenario]');
  const layerPicker=root.querySelector('[data-lesson-layer]');
  const replay=controls.querySelector('[data-replay-trace]');
  const normal=()=>scenarioPicker?.value??'normal';
  const layer=()=>layerPicker?.value??'components';
  const scenarioAt=step=>board.lesson?.scenarios?.find(item=>item.id===normal()&&item.step===step?.id);
  function selection() {
    if(!current) return null;
    const scenario=scenarioAt(current);
    const parent=branchParents.get(current.id);
    const next=mainSteps[mainSteps.indexOf(current)+1];
    const destinations=current.branches?.map(branch=>byId.get(branch.step).node);
    if(destinations&&next) destinations.push(next.node);
    return {node:current.node,edge:scenario?.edge??current.trace?.edge,layer:layer(),scenario:scenario?.id,
      focusCards:parent?[parent.node]:destinations};
  }

  function content(step,mobile=false) {
    const links=step.evidence.map(({label,href,detail})=>`<li><a class="guide-evidence-link" href="${esc(href)}">
      ${icon(href.startsWith('#notes/')?'file':'folder',17)}
      <span><strong>${esc(label)}</strong><small>${esc(detail)}</small></span>${icon('chevron',15)}
    </a></li>`).join('');
    const scenario=scenarioAt(step);
    const trace=scenario?.description??step.trace?.caption;
    const check=step.check;
    return `<div class="guide-copy">
      ${mobile?'':`<h2 tabindex="-1">${esc(step.title)}</h2>`}
      <p class="guide-description">${esc(step.description)}</p>
      ${trace?`<div class="guide-trace${scenario?' guide-trace-scenario':''}"><strong>${esc(scenario?.title??'Connection')}</strong><p>${esc(trace)}</p></div>`:''}
      ${check?`<section class="guide-check"><h3>Predict and reveal</h3><p>${esc(check.question)}</p>
        <details><summary>Reveal answer</summary><p>${esc(check.answer)}</p></details>
      </section>`:''}
      ${links?`<section class="guide-evidence"><h3>Evidence</h3><ul>${links}</ul></section>`:''}
    </div>
    <nav class="guide-outline" aria-label="Walkthrough steps">
      <h3>Walkthrough</h3>
      <ol>${mainSteps.map((item,i)=>`<li><a href="${stepHref(board.id,item.id)}" ${item===step?'aria-current="step"':''}>
        <span class="guide-number" aria-hidden="true">${i+1}</span><span>${esc(item.title)}</span></a>
        ${item.branches?.length?`<ul class="guide-outline-branches">${item.branches.map(branch=>`<li><a href="${stepHref(board.id,branch.step)}" ${branch.step===step.id?'aria-current="step"':''}>${esc(branch.label)}</a></li>`).join('')}</ul>`:''}
      </li>`).join('')}</ol>
      ${mobile?'':'<p class="guide-keys"><kbd>[</kbd> Previous <span aria-hidden="true">·</span> <kbd>]</kbd> Next</p>'}
    </nav>`;
  }

  function show(id,{focus=false,keepMove=null,snapshot}={}) {
    if(snapshot) {
      if(scenarioPicker&&snapshot.scenario) scenarioPicker.value=snapshot.scenario;
      if(layerPicker&&snapshot.layer) layerPicker.value=snapshot.layer;
    }
    current=byId.get(id);
    const step=current;
    controls.hidden=!step;
    sidebar.hidden=!step;
    hint.hidden=!id||Boolean(step);
    root.classList.toggle('is-guided',Boolean(step));
    replay.hidden=!(step?.trace||scenarioAt(step));
    start.href=stepHref(board.id,step?'':steps[0].id);
    start.classList.toggle('primary',!step);
    start.innerHTML=step?'Exit walkthrough':icon('play',16)+'Start walkthrough';
    controls.querySelector('details.lesson-options')?.removeAttribute('open');
    if(!step) {
      sidebar.textContent='';
      if(focus) start.focus({preventScroll:true});
      return;
    }
    const parent=branchParents.get(step.id);
    const index=mainSteps.indexOf(parent??step);
    const position=(index+1)+' of '+mainSteps.length;
    progress.textContent=parent?'Optional branch · from step '+position:'Step '+position;
    mobileTitle.textContent=step.title;
    referenceSummary.hidden=!parent;
    referenceSummary.textContent=parent?step.description:'';
    const branches=step.branches??[];
    const next=mainSteps[index+1];
    const choicesOpen=branches.length>0;
    choices.hidden=!choicesOpen;
    choices.innerHTML=choicesOpen?`${next?`<a class="btn primary" data-destination="${esc(next.node)}" href="${stepHref(board.id,next.id)}">${icon('play',15)}${esc(next.title)}</a>`:''}
      ${branches.map(branch=>`<a class="btn guide-choice-reference" data-destination="${esc(byId.get(branch.step).node)}" href="${stepHref(board.id,branch.step)}">${icon('branch',16)}${esc(branch.label)}</a>`).join('')}`:'';
    moves.previous.hidden=Boolean(parent)||index===0;
    moves.next.hidden=choicesOpen||(!parent&&!next);
    moves.next.innerHTML=parent?'Return<span>to main path</span>':'Next';
    moves.next.setAttribute('aria-label',parent?'Return to main path':'Next');
    const moveSteps={previous:parent??mainSteps[index-1],next:parent??(choicesOpen?undefined:next)};
    for(const [key,el] of Object.entries(moves)) {
      const item=moveSteps[key];
      el.setAttribute('aria-disabled',String(!item));
      if(item) el.href=stepHref(board.id,item.id);
      else el.removeAttribute('href');
    }
    sidebar.innerHTML=content(step);
    if(focus) {
      const move=keepMove&&moves[keepMove];
      const target=move?.hasAttribute('href')&&!move.hidden?move:compact.matches?mobileTitle:sidebar.querySelector('h2');
      target.focus({preventScroll:true});
    }
    return selection();
  }

  for(const type of ['pointerover','focusin','pointerout','focusout']) {
    choices.addEventListener(type,event=>{
      const link=event.target.closest('a[data-destination]');
      if(!link||link.contains(event.relatedTarget)) return;
      previewChoice?.(type.endsWith('out')?null:link.dataset.destination);
    },{signal:abort.signal});
  }
  scenarioPicker?.addEventListener('change',()=>{
    const chosen=board.lesson.scenarios.find(item=>item.id===normal());
    if(chosen&&chosen.step!==current?.id) {
      goTo(stepHref(board.id,chosen.step),scenarioPicker);
      scenarioPicker.closest('details').querySelector('summary').focus({preventScroll:true});
      return;
    }
    updateLesson(show(current?.id));
  },{signal:abort.signal});
  layerPicker?.addEventListener('change',()=>{
    const menu=layerPicker.closest('details');
    menu.open=false;
    menu.querySelector('summary').focus({preventScroll:true});
    updateLesson(selection());
  },{signal:abort.signal});
  replay.addEventListener('click',()=>updateLesson(selection()),{signal:abort.signal});
  controls.querySelector('.guide-open-details').addEventListener('click',()=>{
    if(current) openDetails(current.title,content(current,true));
  },{signal:abort.signal});
  controls.querySelector('[data-copy-step]').addEventListener('click',copyLink,{signal:abort.signal});
  document.addEventListener('keydown',event=>{
    if(!current||event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||
      !['[',']'].includes(event.key)||document.querySelector('dialog[open]')||
      event.target.closest('input,textarea,select,[contenteditable]')) return;
    const move=event.key===']'?'next':'previous';
    if(move==='next'&&!choices.hidden) {
      event.preventDefault();
      choices.querySelector('a')?.focus();
      return;
    }
    const target=moves[move];
    if(target.hasAttribute('href')) {
      event.preventDefault();
      goTo(target.getAttribute('href'),target);
    }
  },{signal:abort.signal});
  return {show,active:()=>Boolean(current),snapshot:()=>({scenario:normal(),layer:layer()}),cleanup:()=>abort.abort()};
}
