import React from 'react';
import { createRoot } from 'react-dom/client';
import CanvasBoard from '../web/src/CanvasBoard';
import {readBoard,type Board} from '../web/src/canvasModel';
import '../web/src/styles.css';
import '../web/src/resources.css';

export function mount(source:string,paths:string[],changed:(text:string)=>void,viewKey:string) {
  let board=readBoard(source);
  if(!board)throw Error('Unsupported board. Open the original in Obsidian to review it.');
  const root=createRoot(document.getElementById('app')!);
  // Keep the original JSON verbatim so undoing the first edit also restores
  // whitespace, optional fields and the clean state of the file.
  const past:string[]=[],future:string[]=[];
  let group='',last=0;
  function update(next:Board,key='') {
    const text=JSON.stringify(next);
    if(source===text||!readBoard(text))return;
    const now=Date.now();
    if(!key||key!==group||now-last>600) {
      past.push(source);
      if(past.length>30)past.shift();
    }
    last=now;group=key;future.length=0;source=text;
    board=next;changed(text);render();
  }
  function step(from:string[],to:string[]) {
    if(!from.length)return;
    group='';to.push(source);source=from.pop()!;
    board=readBoard(source);changed(source);render();
  }
  function render() {
    root.render(<main className="resource-editor">
      <CanvasBoard board={board!} update={update} paths={paths} endpoint="" viewKey={viewKey}
        undo={past.length?()=>step(past,future):undefined} redo={future.length?()=>step(future,past):undefined}/>
    </main>);
  }
  render();
  return ()=>root.unmount();
}
