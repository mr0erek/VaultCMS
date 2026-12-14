import { esc } from './text.js';
import { notePath } from './obsidian-paths.js';

const missing = 'Unsupported query or view. Open this file in Obsidian for the full result.';
const output = content => `<div class="query-output">${content || '<p>No matching notes.</p>'}</div>`;
const unsupported = () => output(`<p>${missing}</p>`);
const list = value => Array.isArray(value) ? value : value == null ? [] : [value];
const propertyName = /^(?:[\w-]+\.)?[\w-]+$/;
const unwrap = value => value.replace(/^(["'])([\s\S]*)\1$/, '$2');

function properties(note,key) {
  const path = notePath(note);
  switch (key) {
    case 'file.name': return path.split('/').at(-1).replace(/\.(md|markdown)$/i,'');
    case 'file.path': return path;
    case 'file.folder': return path.split('/').slice(0,-1).join('/');
    case 'file.ext': return path.split('.').at(-1);
    case 'file.tags': return note.tags.map(tag=>`#${tag}`);
    default: {
      const name=key.replace(/^note\./,'');
      return Object.hasOwn(note.properties??{},name) ? note.properties[name] : ({
        title:note.title,tags:note.tags,aliases:note.aliases,date:note.date,summary:note.summary
      })[name];
    }
  }
}

const string = (value, depth=0) => {
  if (depth>2) return '';
  if (Array.isArray(value)) return value.slice(0,30).map(item=>string(item,depth+1)).join(', ');
  if (value === null || value === undefined) return '';
  return ['string','number','boolean'].includes(typeof value)?String(value):'';
};
const valueOf = value => {
  const raw = value.trim();
  if (/^(?:true|false|null)$/.test(raw)) return JSON.parse(raw);
  if (/^-?\d+(?:\.\d+)?$/.test(raw) && Number.isFinite(Number(raw))) return Number(raw);
  if (/^("[^"\n]*"|'[^'\n]*')$/.test(raw)) return unwrap(raw);
};

function test(left, operator, right) {
  if (operator==='!=') return !test(left,'=',right);
  if (operator==='=' || operator==='==') return list(left).some(value=>value===right || (right!==null && string(value)===string(right))) || left==null&&right===null;
  if (left===null || left===undefined || right===null) return false;
  if (operator==='>=') return left>=right;
  if (operator==='<=') return left<=right;
  if (operator==='>') return left>right;
  return left<right;
}

function expression(raw,current) {
  if(typeof raw!=='string') return null;
  const value=raw.trim();
  const contains=/^(?:contains\(([\w.-]+),\s*(.+)\)|([\w.-]+)\.(contains|startsWith)\((.+)\))$/.exec(value);
  if(contains) {
    const [, fieldA, argA, fieldB, op, argB]=contains;
    const arg=valueOf(argA??argB);
    if (typeof arg!=='string') return null;
    return row=>list(properties(row,fieldA??fieldB)).some(item=>op==='startsWith'?string(item).startsWith(arg):string(item).includes(arg));
  }
  const tag=/^file\.hasTag\((.+)\)$/.exec(value);
  if(tag) {
    const target=valueOf(tag[1]);
    if (typeof target!=='string') return null;
    const name=target.replace(/^#/,'');
    return row=>row.tags.some(item=>item===name||item.startsWith(name+'/'));
  }
  const compare=/^([\w.-]+)\s*(>=|<=|!=|==|=|>|<)\s*(.+)$/.exec(value);
  if(compare) {
    const [, key, op, arg]=compare;
    const val=valueOf(arg);
    if (val!==undefined) return row=>test(properties(row,key),op,val);
    if (current && /^this\.[\w.-]+$/.test(arg)) return row=>test(properties(row,key),op,properties(current,arg.slice(5)));
    return null;
  }
  if (propertyName.test(value)) return row=>Boolean(properties(row,value));
  return null;
}

function baseFilter(raw,current,count={n:0}) {
  if (++count.n>50) return null;
  if (raw===undefined) return ()=>true;
  if (typeof raw==='string') return expression(raw,current);
  if (!raw||typeof raw!=='object'||Array.isArray(raw)) return null;
  const modes=Object.keys(raw);
  const key=modes[0];
  if (modes.length!==1 || !['and','or','not'].includes(key)) return null;
  const clauses=list(raw[key]).map(item=>baseFilter(item,current,count));
  if (clauses.some(clause=>!clause)) return null;
  if(key==='and') return row=>clauses.every(clause=>clause(row));
  if(key==='or') return row=>clauses.some(clause=>clause(row));
  return row=>clauses.every(clause=>!clause(row));
}

const sortRows = (rows,columns) => [...rows].sort((a,b)=>{
  for(const {property,direction} of columns) {
    const first=properties(a,property),second=properties(b,property);
    const order=typeof first==='number'&&typeof second==='number'?first-second
      : string(first).localeCompare(string(second),undefined,{numeric:true});
    if(order) return direction==='DESC'?-order:order;
  }
  return a.title.localeCompare(b.title);
});
const noteLabel = (note,link) => `<a href="${esc(link(note))}">${esc(note.title)}</a>`;
const cell = (note,field,link) => field==='file.name' || field==='file.link' ? noteLabel(note,link) : esc(string(properties(note,field)));
const limitRows = value => Math.min(300,Math.max(0,Number.isInteger(Number(value)) ? Number(value) : 150));

function table(rows,fields,link,annotateId,empty='No matching notes.') {
  if (!rows.length) return `<p>${empty}</p>`;
  const header = fields.map(field=>`<th scope="col">${esc(field.title)}</th>`).join('');
  return `<div class="query-table" tabindex="0"><table><thead><tr>${annotateId?'<th scope="col">Note</th>':''}${header}</tr></thead><tbody>
  ${rows.map(note=>`<tr>${annotateId?`<th scope="row">${noteLabel(note,link)}</th>`:''}${fields.map(field=>`<td>${cell(note,field.key,link)}</td>`).join('')}</tr>`).join('')}
  </tbody></table></div>`;
}

export function basesView(data,viewName,notes,current,link) {
  const views = list(data.views);
  const view = viewName ? views.find(view=>view?.name===viewName) : views[0];
  if (!view||!['list','table','cards'].includes(view.type) || data.formulas || view.groupBy || view.summaries) return unsupported();
  const global=baseFilter(data.filters,current),local=baseFilter(view.filters,current);
  if (!global || !local) return unsupported();
  const fields=list(view.order??['file.name']).filter(key=>typeof key==='string'&&propertyName.test(key))
    .slice(0,16).map(key=>({key,title:data.properties?.[key]?.displayName??key.replace(/^(file|note)\./,'')}));
  if(!fields.length) return unsupported();
  const sort=list(view.sort).filter(column=>typeof column?.property==='string'&&propertyName.test(column.property))
    .slice(0,5).map(column=>({...column,direction:String(column.direction).toUpperCase()}));
  const rows=sortRows(notes.filter(note=>global(note)&&local(note)),sort).slice(0,limitRows(view.limit??150));
  const body=view.type==='table'?table(rows,fields,link,false):rows.length
    ? `<ul class="${view.type==='cards'?'base-cards':''}">${rows.map(note=>`<li>${noteLabel(note,link)}
      ${fields.filter(field=>field.key!=='file.name').map(field=>`<span>${cell(note,field.key,link)}</span>`).join('')}</li>`).join('')}</ul>`:'';
  return output(`<h4>${esc(view.name||'Base')}</h4>${body||'<p>No matching notes.</p>'}`);
}

export function dataview(raw,notes,current,link) {
  if(!link) return '';
  if(raw.length>6000) return unsupported();
  const [head,...clauses]=raw.trim().split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
  const format=/^(LIST|TABLE|TASK)(?:\s+(WITHOUT ID))?(?:\s+(.+))?$/i.exec(head??'');
  if(!format) return unsupported();
  const [,kind,withoutId,fields='']=format;
  let filtered=notes;
  let maximum=150;
  let sorting=[];
  let taskStatus;
  for(const clause of clauses) {
    const [statement,...rest]=clause.split(/\s+/);
    const arg=rest.join(' ');
    switch(statement.toUpperCase()) {
      case 'FROM':
        if(/^"[^"]*"$/.test(arg)) {
          const dir=unwrap(arg).replace(/\/$/,'');
          filtered=filtered.filter(note=>!dir||properties(note,'file.folder')===dir||properties(note,'file.folder').startsWith(dir+'/'));
        } else if(/^#[\w/-]+$/.test(arg)) filtered=filtered.filter(note=>note.tags.some(tag=>`#${tag}`===arg||`#${tag}`.startsWith(arg+'/')));
        else return unsupported();
        break;
      case 'WHERE': {
        if(kind.toUpperCase()==='TASK' && /^(?:!|NOT\s+)?completed$/i.test(arg)) {
          taskStatus=arg.toLowerCase()==='completed';
          break;
        }
        const filter=expression(arg,current);
        if(!filter) return unsupported();
        filtered=filtered.filter(filter);
        break;
      }
      case 'SORT': {
        sorting=arg.split(',').map(entry=>/^([\w.-]+)(?:\s+(ASC|DESC))?$/i.exec(entry.trim()));
        if(sorting.some(match=>!match)) return unsupported();
        sorting=sorting.map(match=>({property:match[1],direction:match[2]?.toUpperCase()}));
        break;
      }
      case 'LIMIT':
        if(!/^\d+$/.test(arg)) return unsupported();
        maximum=limitRows(arg);
        break;
      default: return unsupported();
    }
  }
  if(sorting.length) filtered=sortRows(filtered,sorting);
  const rows=filtered.slice(0,maximum);
  if(kind.toUpperCase()==='TASK') {
    if(fields) return unsupported();
    const tasks=rows.flatMap(note=>{
      const taskLines = note.body.replace(/^```[^\n]*\n[\s\S]*?^```[^\n]*$/gm,'');
      return [...taskLines.matchAll(/^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/gm)].filter(match=>taskStatus===undefined||taskStatus===(match[1]!==' ')).slice(0,100)
        .map(match=>`<li>${match[1]===' '?'☐':'☑'} ${esc(match[2])} <span>· ${noteLabel(note,link)}</span></li>`);
    }).slice(0,maximum);
    return output(tasks.length?`<ul class="query-tasks">${tasks.join('')}</ul>`:'<p>No matching tasks.</p>');
  }
  if(kind.toUpperCase()==='TABLE') {
    const columns=fields.split(',').filter(Boolean).map(column=>/^([\w.-]+)(?:\s+AS\s+("[^"]+"|'[^']+'))?$/i.exec(column.trim()));
    if(columns.some(column=>!column)||columns.length>16||(!columns.length&&withoutId)) return unsupported();
    return output(table(rows,columns.map(match=>({key:match[1],title:match[2]?unwrap(match[2]):match[1]})),link,!withoutId));
  }
  if(fields&&!propertyName.test(fields)) return unsupported();
  return output(rows.length?`<ul>${rows.map(note=>`<li>${withoutId?'':noteLabel(note,link)}${fields?` ${cell(note,fields,link)}`:''}</li>`).join('')}</ul>`:'');
}
