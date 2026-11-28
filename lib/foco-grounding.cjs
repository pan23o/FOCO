'use strict';
const normalize=value=>String(value||'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const key=value=>normalize(value).replace(/ /g,'');
function groundStructured(text,source,action){
 const original=' '+normalize(source)+' ',contains=(value,min=3)=>{const n=normalize(value);return n.length>=min&&original.includes(' '+n+' ')};
 const blocks=[];let current=null,title='Tema de estudio';
 const startKeys=new Set(['concepto','lista','comparacion','caso','pregunta','vf','problema','dato','tarjeta','error']);
 for(const raw of String(text).replace(/\r/g,'').split('\n')){
  const line=raw.trim().replace(/\*\*/g,'');if(!line||/^```|^FOCO[ -]TEMA|^FIN DEL TEMA$/i.test(line))continue;
  const match=line.replace(/^#+\s*/,'').match(/^([^:]{1,35}):\s*(.*)$/),name=match?key(match[1]):'';
  if(name==='tema'){title=match[2].slice(0,160);continue}
  if(name==='seccion'){current=null;continue}
  if(startKeys.has(name)){current={kind:name,value:match[2],lines:[]};blocks.push(current);continue}
  if(current)current.lines.push(line);
 }
 const field=(block,name)=>{const row=block.lines.find(line=>key(line.split(':')[0])===name);return row?row.slice(row.indexOf(':')+1).trim():''};
 const accepted=[];let omitted=0;
 for(const block of blocks){
  let value='';const v=block.value;
  if(block.kind==='concepto'&&action==='structure'){
   const definition=field(block,'definicion')||field(block,'def');
   if(contains(v)&&contains(definition,12)){
    value='CONCEPTO: '+v+'\nDEFINICIÓN: '+definition;
    const group=field(block,'grupo');if(group)value+='\nGRUPO: '+group.slice(0,120);
    for(const [name,label] of [['clave','CLAVE'],['ejemplo','EJEMPLO']]){const excerpt=field(block,name);if(excerpt&&contains(excerpt,12))value+='\n'+label+': '+excerpt}
   }
  }else if(block.kind==='lista'&&action==='structure'){
   const items=block.lines.filter(line=>/^[-*•]\s/.test(line)).map(line=>line.replace(/^[-*•]\s+/,''));
   if(contains(v)&&items.length>=2&&items.every(item=>{const [name,...description]=item.split(':');return contains(name)&&(!description.length||contains(description.join(':'),6))}))value='LISTA: '+v+'\nORDEN: '+(/^(si|sí)$/i.test(field(block,'orden'))?'sí':'no')+'\n'+items.map(x=>'- '+x).join('\n');
  }else if(block.kind==='comparacion'&&action==='structure'){
   const sides=v.split(/\s+(?:vs\.?|versus)\s+/i),rows=block.lines.filter(line=>/^[-*•]\s/.test(line));
   const validRows=rows.filter(line=>{const i=line.indexOf(':');if(i<0)return false;const values=line.slice(i+1).split('|');return values.length===2&&values.every(x=>contains(x,6))});
   if(sides.length===2&&sides.every(x=>contains(x))&&validRows.length)value='COMPARACIÓN: '+v+'\n'+validRows.join('\n');
  }else if(['caso','pregunta','problema'].includes(block.kind)){
   const evidence=field(block,'evidencia'),answer=field(block,'respuesta')||field(block,'correcta');
   if(contains(evidence,12)&&contains(answer))value=block.kind.toUpperCase()+': '+v+'\n'+block.lines.join('\n');
  }else if(block.kind==='vf'){
   const parts=v.split('|').map(x=>x.trim());if(parts.length>=4&&/^[VF]$/i.test(parts[1])&&contains(parts[3],12))value='VF: '+v;
  }else if(block.kind==='dato'){
   const parts=v.split('|').map(x=>x.trim());if(parts.length>=4&&contains(parts[1])&&contains(parts[3],12))value='DATO: '+v;
  }else if(block.kind==='tarjeta'&&action==='structure'){
   const parts=v.split('|').map(x=>x.trim());if(parts.length===2&&contains(parts[1]))value='TARJETA: '+v;
  }
  if(value)accepted.push(value);else omitted++;
 }
 const usable=action==='structure'?accepted.some(x=>x.startsWith('CONCEPTO:')):accepted.some(x=>/^(CASO|PREGUNTA|VF|PROBLEMA|DATO):/.test(x));
 if(!usable)throw Object.assign(new Error('FOCO no encontró suficientes definiciones o evidencias literales en los apuntes para validar este resultado. No se aplicó. Prueba con un apartado más breve y completo.'),{code:'GROUNDING'});
 return{text:'FOCO-TEMA v3\nTEMA: '+title+'\n## SECCIÓN: Material revisado\n'+accepted.join('\n\n')+'\nFIN DEL TEMA',quality:{checkedBlocks:blocks.length,omittedBlocks:omitted,check:'source-excerpts'}};
}
function checkResourceQuotes(text,source){
 const original=' '+normalize(source)+' ',quotes=[...String(text).matchAll(/«([^»]{12,600})»/g)].map(m=>m[1]);
 if(!quotes.length||quotes.some(q=>!original.includes(' '+normalize(q)+' ')))throw Object.assign(new Error('El material no incluyó citas literales verificables de tus apuntes. No se guardó como trabajo completo. Vuelve a pedirlo con un apartado más breve.'),{code:'GROUNDING'});
 return{text,quality:{checkedQuotes:quotes.length,omittedBlocks:0,check:'source-quotes'}};
}
module.exports={groundStructured,checkResourceQuotes};
