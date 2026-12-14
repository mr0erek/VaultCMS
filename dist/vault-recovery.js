import { legacyNamespace } from './legacy-namespace.js';
import { attachmentBlob } from './obsidian-media.js';
import { homeVault, listVaults, readVault } from './obsidian-vaults.js';
import { exportObsidianFiles, makeBackup } from './vault-backup.js';
import { esc } from './text.js';

const storageKeys=['obsidian-vault-workspace-v1',legacyNamespace+'-workspace-v1'];

export async function mountRecovery(panel,{download,downloadName}) {
  let home, catalog=[];
  try {
    const saved=JSON.parse(storageKeys.map(key=>localStorage.getItem(key)).find(Boolean)??'null');
    if (Array.isArray(saved?.notes) && Array.isArray(saved?.boards)) home=saved;
  } catch { /* Imported vaults can still be recovered. */ }
  let blocked=false;
  try { catalog=(await listVaults()).filter(vault=>vault.id!==homeVault.id); }
  catch { blocked=true; }
  const vaults=home?[homeVault,...catalog]:catalog;
  if (!panel.isConnected) return;
  panel.innerHTML=`<section class="recovery-panel">
    <h2>Vaults on this device</h2>
    <p>After exporting, extract the ZIP and copy the files you want to publish into the project’s Obsidian vault.</p>
    ${blocked?'<p>Browser vault storage is unavailable. Try opening the original browser profile and address.</p>':''}
    ${vaults.length?`<label>Saved vault <select class="field" id="legacy-vault">
      ${vaults.map(vault=>`<option value="${esc(vault.id)}">${esc(vault.name)}</option>`).join('')}
    </select></label>
    <div class="button-row">
      <button type="button" class="btn primary" data-recover="vault">Export Obsidian ZIP</button>
      <button type="button" class="btn" data-recover="documents">Export without attachments</button>
      <button type="button" class="btn" data-recover="backup">Download workspace backup</button>
      <button type="button" class="btn" data-recover="attachments">List individual attachments</button>
    </div><p role="status" class="recovery-status"></p><div class="recovery-attachments"></div>`
    : '<p>No saved vaults found in this browser.</p>'}
  </section>`;
  const select=panel.querySelector('select');
  if (!select) return;
  try {
    const id=storageKeys.map(key=>localStorage.getItem(key+'-active-vault')).find(Boolean);
    if (vaults.some(vault=>vault.id===id)) select.value=id;
  } catch { /* Use the first available vault. */ }
  const buttons=[...panel.querySelectorAll('[data-recover]')];
  const status=panel.querySelector('[role=status]');
  const attachments=panel.querySelector('.recovery-attachments');
  let listed=[];
  select.addEventListener('change',()=>{ listed=[]; attachments.replaceChildren(); status.textContent=''; });
  panel.addEventListener('click',async event=>{
    const file=event.target.closest('[data-attachment]')?.dataset.attachment;
    if (file!==undefined && listed[file]) {
      const item=listed[file], blob=attachmentBlob(item);
      if (blob) download(item.path.split('/').at(-1),blob,blob.type);
      else status.textContent='The original bytes for this file are unavailable.';
      return;
    }
    const action=event.target.closest('[data-recover]')?.dataset.recover;
    if (!action) return;
    const selected=vaults.find(vault=>vault.id===select.value);
    if (!selected) return;
    select.disabled=true;
    buttons.forEach(button=>button.disabled=true);
    status.textContent='Reading saved vault…';
    try {
      const data=selected.id===homeVault.id?home:await readVault(selected.id);
      if (!panel.isConnected) return;
      if (action==='attachments') {
        listed=data.assets??[];
        attachments.innerHTML=listed.length?`<ul>${listed.map((item,index)=>
          `<li><button type="button" class="btn" data-attachment="${index}">${esc(item.path)}</button></li>`).join('')}</ul>`:'';
        status.textContent=listed.length?'Use the listed paths to restore attachments in the same folders.':'No saved attachments.';
      } else {
        const name=downloadName(selected.name);
        if (action==='backup') {
          const backup=await makeBackup(data);
          if (!panel.isConnected) return;
          download(name+'-workspace.zip',backup,'application/zip');
        } else {
          const zip=await exportObsidianFiles(action==='documents'?{...data,assets:[]}:data);
          if (!panel.isConnected) return;
          download(name+'-obsidian.zip',zip,'application/zip');
        }
        status.textContent='Download started. The browser copy is still available.';
      }
    } catch (error) {
      status.textContent=error.message||'The browser vault could not be exported.';
    } finally {
      select.disabled=false;
      buttons.forEach(button=>button.disabled=false);
    }
  });
}
