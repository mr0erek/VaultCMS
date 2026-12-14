const midnight={bg:'#0a0f15',rail:'#0b1017',surface:'#0f161f',text:'#e8eef6',soft:'#b1bdcf',muted:'#8494a8',accent:'#69ebed',accentText:'#092027',line:'#324657',canvas:'#0b141e',node:'#112532',edge:'#5695a5',secondary:'#b4a2ed',keyword:'#d7a6ff',string:'#8ce2ad',comment:'#a0adbf',number:'#ffc68e'};
const baseThemes={
  dusk:{label:'Alpine dusk',scheme:'dark',colors:{
    bg:'#101115',rail:'#141519',surface:'#191a20',text:'#f2f2f7',soft:'#c4c4d0',muted:'#a1a2b4',
    accent:'#b39aff',accentText:'#1d1335',line:'#303139',canvas:'#14151b',node:'#20212b',edge:'#8889ad',
    secondary:'#72d9cc',keyword:'#c4a3ff',string:'#96d8bf',comment:'#999cb0',number:'#f1b381'
  }},
  daylight:{label:'Daylight',scheme:'light',colors:{
    bg:'#f8f8fc',rail:'#f1f1f7',surface:'#ffffff',text:'#202130',soft:'#484961',muted:'#646579',
    accent:'#6948c1',accentText:'#ffffff',line:'#d9d9e7',canvas:'#f6f5fc',node:'#ffffff',edge:'#757492',
    secondary:'#146e68',keyword:'#7643a4',string:'#1d7155',comment:'#69677b',number:'#97521b'
  }},
  'noir-dark':{label:'Terminal Noir Dark',scheme:'dark',colors:{
    bg:'#0b1219',rail:'#101b26',surface:'#142230',text:'#d9e4e9',soft:'#b7cad2',muted:'#9eb1bc',
    accent:'#67cbd5',accentText:'#071216',line:'#3a5662',canvas:'#0c1820',node:'#142b37',edge:'#83b3be',
    secondary:'#b6a4e3',keyword:'#c5a8e8',string:'#d9b77d',comment:'#95b0ba',number:'#a9cce5'
  }},
  'noir-light':{label:'Terminal Noir Light',scheme:'light',colors:{
    bg:'#f2f6f7',rail:'#e5edef',surface:'#f9fcfc',text:'#20323a',soft:'#3b515b',muted:'#4f6570',
    accent:'#126470',accentText:'#ffffff',line:'#94aeb8',canvas:'#e4edf0',node:'#f5f9fa',edge:'#4b6975',
    secondary:'#62488e',keyword:'#654b8d',string:'#73501c',comment:'#4c6871',number:'#295684'
  }},
  midnight:{label:'Midnight Cyan',scheme:'dark',colors:midnight},
  synthwave:{label:'Synthwave',scheme:'dark',colors:{bg:'#170f24',rail:'#1d122c',surface:'#271735',text:'#fcf0ff',soft:'#e8cde9',muted:'#c4a8cb',accent:'#ff82cf',accentText:'#291025',line:'#62437c',canvas:'#1e122e',node:'#34204c',edge:'#e6a0f2',secondary:'#87f8e3',keyword:'#ff9bdb',string:'#94f9dc',comment:'#c3a6d5',number:'#ffe394'}},
  paper:{label:'Paper',scheme:'light',colors:{bg:'#f9f7f2',rail:'#f1ede5',surface:'#fffdfa',text:'#252423',soft:'#4a4843',muted:'#5d5a52',accent:'#225859',accentText:'#ffffff',line:'#c9c1b3',canvas:'#f4eee3',node:'#fffaf0',edge:'#4a7472',secondary:'#694083',keyword:'#7f256f',string:'#25582d',comment:'#625b50',number:'#93451e'}},
  contrast:{label:'High Contrast',scheme:'dark',colors:{bg:'#000000',rail:'#090909',surface:'#141414',text:'#ffffff',soft:'#e8e8e8',muted:'#cecece',accent:'#ffed67',accentText:'#111111',line:'#acacac',canvas:'#000000',node:'#151515',edge:'#e6e6e6',secondary:'#83dfff',keyword:'#ffb5e9',string:'#aef5b5',comment:'#d0d0d0',number:'#ffe577'}}
};

const interaction = {
  dusk:{scrollbarThumb:'#666778',scrollbarTrack:'#16171e',positive:'#76d8ad',caution:'#edbd77',
    negative:'#ff8fa0',notice:'#80bafa',cardRed:'#ee90b0',cardOrange:'#f4a47b',
    cardAmber:'#f1bf75',cardGreen:'#74daba',cardCyan:'#83baff',cardViolet:'#b39aff'},
  daylight:{scrollbarThumb:'#828099',scrollbarTrack:'#e6e5ef',positive:'#1c734f',caution:'#895819',
    negative:'#b33751',notice:'#2863ac',cardRed:'#af3366',cardOrange:'#984912',
    cardAmber:'#885b0d',cardGreen:'#176751',cardCyan:'#205fab',cardViolet:'#6948c1'},
  'noir-dark':{scrollbarThumb:'#80a2b0',scrollbarTrack:'#172a36',positive:'#8fc9a8',caution:'#e2b36d',
    negative:'#f0a0a0',notice:'#b6a4e3',cardRed:'#db91ad',cardOrange:'#d99470',
    cardAmber:'#e2b36d',cardGreen:'#8fc9a8',cardCyan:'#67cbd5',cardViolet:'#b6a4e3'},
  'noir-light':{scrollbarThumb:'#5d7a87',scrollbarTrack:'#dce7ea',positive:'#286748',caution:'#825114',
    negative:'#963f50',notice:'#62488e',cardRed:'#963f50',cardOrange:'#875027',
    cardAmber:'#825114',cardGreen:'#286748',cardCyan:'#126470',cardViolet:'#62488e'},
  midnight:{scrollbarThumb:'#7597ac',scrollbarTrack:'#151f29',positive:'#78cba8',caution:'#efba70',negative:'#f093a0',notice:'#baa5f1',cardRed:'#d78287',cardOrange:'#de9b66',cardAmber:'#dfc47c',cardGreen:'#75c6a3',cardCyan:'#70d7df',cardViolet:'#a99be5'},
  synthwave:{scrollbarThumb:'#c788bc',scrollbarTrack:'#301c3f',positive:'#87f8e3',caution:'#ffde8a',negative:'#ff8aab',notice:'#b6a1ff',cardRed:'#ff849d',cardOrange:'#ffab7d',cardAmber:'#ffe394',cardGreen:'#a1f6bd',cardCyan:'#87f8e3',cardViolet:'#ca9afe'},
  paper:{scrollbarThumb:'#665d50',scrollbarTrack:'#e5ded1',positive:'#296045',caution:'#895018',negative:'#972c44',notice:'#644483',cardRed:'#983748',cardOrange:'#974e26',cardAmber:'#825b0c',cardGreen:'#3d6b48',cardCyan:'#276665',cardViolet:'#73558c'},
  contrast:{scrollbarThumb:'#e8e8e8',scrollbarTrack:'#171717',positive:'#aef5b5',caution:'#ffed67',negative:'#ff9cb2',notice:'#83dfff',cardRed:'#ff9cb2',cardOrange:'#ffb48c',cardAmber:'#ffed67',cardGreen:'#aef5b5',cardCyan:'#83dfff',cardViolet:'#e5b5ff'}
};

export const themes=Object.fromEntries(Object.entries(baseThemes).map(([id,theme])=>
  [id,{...theme,colors:{...theme.colors,...interaction[id]}}]));


const face=(file,weight)=>({file,weight});
export const fonts={
  system:{label:'System sans',stack:'system-ui,sans-serif',faces:[]},
  inter:{label:'Inter',stack:'Inter,system-ui,sans-serif',faces:[face('inter.woff2','100 900')]},
  atkinson:{label:'Atkinson Hyperlegible',stack:'Atkinson,system-ui,sans-serif',faces:[face('atkinson-hyperlegible-latin-400-normal.woff2','400'),face('atkinson-hyperlegible-latin-700-normal.woff2','700')]},
  serif:{label:'Source Serif 4',stack:'SourceSerif,Georgia,serif',faces:[face('source-serif-4-latin-wght-normal.woff2','200 900')]},
  mono:{label:'System monospace',stack:'ui-monospace,monospace',faces:[]},
  jetbrains:{label:'JetBrains Mono',stack:'JetBrains,ui-monospace,monospace',faces:[face('jetbrains-mono.woff2','100 800')]},
  ibm:{label:'IBM Plex Mono',stack:'IBMPlexMono,ui-monospace,monospace',faces:[face('ibm-plex-mono-latin-400-normal.woff2','400'),face('ibm-plex-mono-latin-700-normal.woff2','700')]},
  sourceCode:{label:'Source Code Pro',stack:'SourceCodePro,ui-monospace,monospace',faces:[face('source-code-pro-latin-400-normal.woff2','400'),face('source-code-pro-latin-700-normal.woff2','700')]}
};
export const fontRoles={
  headingFont:['system','inter','atkinson','serif','mono','jetbrains'],
  bodyFont:['system','inter','atkinson','serif','mono','jetbrains'],
  codeFont:['mono','jetbrains','ibm','sourceCode']
};
export const colorLabels={bg:'Page background',rail:'Sidebar',surface:'Panels',text:'Main text',soft:'Reading text',muted:'Secondary text',accent:'Accent and links',accentText:'Text on accent',line:'Borders',canvas:'Canvas background',node:'Canvas cards',edge:'Connections',secondary:'Graph highlight',keyword:'Code keywords',string:'Code strings',comment:'Code comments',number:'Code numbers',scrollbarThumb:'Scrollbar thumb',scrollbarTrack:'Scrollbar track',positive:'Success',caution:'Warning',negative:'Error',notice:'Note and quote',cardRed:'Canvas red',cardOrange:'Canvas orange',cardAmber:'Canvas amber',cardGreen:'Canvas green',cardCyan:'Canvas cyan',cardViolet:'Canvas violet'};
export const defaultAppearance={theme:'midnight',headingFont:'inter',bodyFont:'inter',codeFont:'jetbrains',size:16,lineHeight:1.65,width:78,radius:12,density:'comfortable',glow:false,motion:true,colors:{}};
export const isThemeColor = value => typeof value==='string'&&/^#[a-f0-9]{6}$/i.test(value);
const bound=(value,fallback,min,max,decimal=0)=>{
  if (value===null||value===''||!Number.isFinite(Number(value))) return fallback;
  const clipped=Math.max(min,Math.min(max,Number(value)));
  return Number(clipped.toFixed(decimal));
};
export function cleanAppearance(raw) {
  const value={...defaultAppearance,...raw};
  return {
    theme:Object.hasOwn(themes,value.theme)||value.theme==='system'?value.theme:defaultAppearance.theme,
    ...Object.fromEntries(Object.entries(fontRoles).map(([role,list])=>[role,list.includes(value[role])?value[role]:defaultAppearance[role]])),
    size:bound(value.size,16,13,24),lineHeight:bound(value.lineHeight,1.65,1.3,2.1,2),
    width:bound(value.width,78,45,105),radius:bound(value.radius,12,0,24),
    density:value.density==='compact'?'compact':'comfortable',
    glow:value.glow===true,motion:value.motion!==false,
    colors:Object.fromEntries(Object.keys(colorLabels).flatMap(key=>isThemeColor(value.colors?.[key])?[[key,value.colors[key]]]:[]))
  };
}

export function decodeTheme(raw) {
  if (!raw || raw.format!=='portfolio-theme' || raw.version!==1 || !raw.appearance || Array.isArray(raw.appearance) || typeof raw.appearance!=='object') {
    throw Error('Choose a version 1 portfolio theme JSON file.');
  }
  const look=raw.appearance;
  if (look.theme && look.theme!=='system' && !Object.hasOwn(themes,look.theme)) throw Error('This theme uses an unknown preset.');
  if (look.colors !== undefined && (!look.colors || typeof look.colors!=='object' || Array.isArray(look.colors) ||
    Object.entries(look.colors).some(([key,value])=>!Object.hasOwn(colorLabels,key)||!isThemeColor(value)))) {
    throw Error('Use supported color fields and six-digit hex values.');
  }
  return cleanAppearance(look);
}

export function effectiveTheme(look,dark=true) {
  return look.theme==='system'?(dark?'midnight':'paper'):look.theme;
}

function colorVars(palette) {
  return Object.fromEntries(Object.entries(palette).map(([key,value])=>[`--theme-${key.replace(/[A-Z]/g,char=>'-'+char.toLowerCase())}`,value]));
}
export function themeColors(look,dark=true) {
  return {...themes[effectiveTheme(look,dark)].colors,...look.colors};
}
export function lookVariables(look,dark=true) {
  const base=themes[effectiveTheme(look,dark)];
  return {
    ...colorVars(themeColors(look,dark)),
    'color-scheme':base.scheme,
    '--font-heading':fonts[look.headingFont].stack,'--font-reading':fonts[look.bodyFont].stack,
    '--font-code':fonts[look.codeFont].stack,'--reading-size':`${look.size}px`,
    '--reading-line':String(look.lineHeight),'--reading-width':`${look.width}ch`,
    '--frame-radius':`${look.radius}px`,'--space-factor':look.density==='compact'?'.76':'1',
    '--heading-glow':look.glow?'0 0 13px var(--theme-accent)':'none'
  };
}
const declaration=rules=>Object.entries(rules).map(([key,value])=>`${key}:${value}`).join(';');

export function startupAppearanceCSS(look) {
  const light=look.theme==='system'?`@media(prefers-color-scheme:light){:root{${declaration(lookVariables(look,false))}}}`:'';
  return `:root{${declaration(lookVariables(look))}}${light}\n`;
}

export function visitorAppearanceCSS(look) {
  const presetRules=Object.entries(themes).map(([id,theme])=>`:root[data-reader-theme="${id}"]{${declaration({...colorVars(theme.colors),'color-scheme':theme.scheme})}}`);
  const mediaRule=(scheme,dark)=>`@media(prefers-color-scheme:${scheme}){:root[data-reader-theme="system"]{${declaration({...colorVars(themes[dark?'midnight':'paper'].colors),'color-scheme':scheme})}}${look.theme==='system'? `:root:not([data-reader-theme]){${declaration(lookVariables(look,dark))}}`:''}}`;
  return `:root{${declaration(lookVariables(look))}}${presetRules.join('')}${mediaRule('light',false)}${mediaRule('dark',true)}${look.motion?'':':root *, :root *::before, :root *::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}'}`;
}

export function faceRules(ids,urlFor) {
  return [...new Set(ids)].flatMap(id=>fonts[id].faces.map(({file,weight})=>
    `@font-face{font-family:${fonts[id].stack.split(',')[0]};src:url("${urlFor(file)}") format("woff2");font-weight:${weight};font-display:swap}`
  )).join('');
}

function luminance(color) {
  const channels=color.slice(1).match(/../g).map(part=>{
    const value=parseInt(part,16)/255;
    return value<=.04045?value/12.92:((value+.055)/1.055)**2.4;
  });
  return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722;
}
export function contrastChecks(look,dark=true) {
  const palette=themeColors(look,dark);
  return [['Text on panels','text','surface'],['Reading text on panels','soft','surface'],
    ['Secondary text on panels','muted','surface'],['Links on panels','accent','surface'],['Primary button','accentText','accent'],
    ['Text on canvas cards','text','node'],['Links on canvas cards','accent','node'],['Focus on panels','accent','surface',3],
    ['Canvas edges','edge','canvas',3],['Scrollbar thumb on track','scrollbarThumb','scrollbarTrack',3]].map(([label,foreground,background,minimum=4.5])=>{
    const values=[luminance(palette[foreground]),luminance(palette[background])].sort((a,b)=>b-a);
    return {label,minimum,ratio:(values[0]+.05)/(values[1]+.05)};
  });
}
