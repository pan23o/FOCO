(function(){
'use strict';
let current=null,last=null,connection=null,view={phase:'idle',usage:null,meta:null,error:''};
try{const saved=JSON.parse(localStorage.getItem('foco_ai_usage_v1')||'null');if(saved&&typeof saved.provider==='string'&&typeof saved.model==='string'&&Number.isFinite(saved.verifiedAt))last=saved}catch{}
const listeners=new Set(),emit=()=>{listeners.forEach(fn=>{try{fn()}catch{}});window.dispatchEvent(new CustomEvent('foco:ai-state'));renderMeters()};
function abortError(){return new DOMException('Solicitud cancelada.','AbortError')}
function check(job){if(!job||current!==job||job.signal.aborted)throw abortError()}
function begin(label){if(current)throw new Error('Ya hay un trabajo de IA en marcha. Termínalo o cancélalo antes de empezar otro.');const controller=new AbortController();current={id:Date.now().toString(36)+Math.random().toString(36).slice(2),label,controller,signal:controller.signal};view={phase:'connecting',usage:null,meta:null,error:''};emit();return current}
function end(job){if(current!==job)return;current=null;if(view.phase!=='error')view.phase='idle';emit()}
function cancel(){current?.controller.abort()}
function partialText(raw){
 const match=/"text"\s*:\s*"/.exec(raw);if(!match)return'';let result='';
 for(let i=match.index+match[0].length;i<raw.length;i++){const c=raw[i];if(c==='"')break;if(c!=='\\'){result+=c;continue}const next=raw[++i];if(next===undefined)break;if(next==='u'){const hex=raw.slice(i+1,i+5);if(!/^[a-f\d]{4}$/i.test(hex))break;result+=String.fromCharCode(parseInt(hex,16));i+=4}else result+=({n:'\n',r:'\r',t:'\t',b:'',f:'','"':'"','\\':'\\','/':'/'}[next]??'')}
 return result;
}
async function request(payload,options={}){
 const own=!options.job,job=options.job||begin(payload.action),controller=new AbortController();
 check(job);const abort=()=>controller.abort();job.signal.addEventListener('abort',abort,{once:true});
 let timedOut=false,raw='',done=null,buffer='',eventType='message',data=[],reader,meta=null;
 view={phase:'connecting',usage:null,meta:null,error:''};emit();
 const timer=setTimeout(()=>{timedOut=true;controller.abort()},58000);
 const notify=()=>{check(job);options.onUpdate?.({preview:partialText(raw),characters:raw.length,usage:view.usage,meta,phase:view.phase})};
 const frame=()=>{
  if(!data.length){eventType='message';return}const value=data.join('\n');data=[];
  let packet;try{packet=JSON.parse(value)}catch{throw new Error('FOCO recibió un fragmento inválido. Vuelve a intentarlo.')}
  if(eventType==='error')throw Object.assign(new Error(packet.error||'La IA interrumpió la respuesta.'),{code:packet.code});
  if(eventType==='meta'){meta=packet;view.meta=packet;view.phase='receiving';emit()}
  if(eventType==='usage'){view.usage=packet;emit()}
  if(eventType==='delta'){raw+=String(packet.text||'');if(raw.length>240000)throw new Error('La respuesta supera el tamaño permitido.');notify()}
  if(eventType==='done'){done=packet;view.usage=packet.usage;view.meta=packet;view.phase='complete';emit()}
  eventType='message';
 };
 const line=value=>{value=value.replace(/\r$/,'');if(!value){frame();return}if(value.startsWith('event:'))eventType=value.slice(6).trim();if(value.startsWith('data:'))data.push(value.slice(5).replace(/^ /,''))};
 try{
  const response=await fetch('/api/foco',{method:'POST',headers:{'Content-Type':'application/json',Accept:'text/event-stream'},body:JSON.stringify(payload),signal:controller.signal,cache:'no-store'});
  check(job);
  if(!response.ok){let error={};try{error=await response.json()}catch{}throw Object.assign(new Error(error.error||'FOCO no pudo conectar con la IA.'),{code:error.code,retryAfter:error.retryAfter})}
  if((response.headers.get('content-type')||'').includes('text/event-stream')){
   if(!response.body)throw new Error('El navegador no recibió la respuesta.');reader=response.body.getReader();const decoder=new TextDecoder();
   while(true){const part=await reader.read();check(job);buffer+=decoder.decode(part.value||new Uint8Array(),{stream:!part.done});if(buffer.length>500000)throw new Error('Respuesta demasiado grande.');let index;while((index=buffer.indexOf('\n'))>=0){line(buffer.slice(0,index));buffer=buffer.slice(index+1)}if(part.done)break}
   if(buffer)line(buffer);frame();
   if(!done)throw new Error('La conexión se cerró antes de confirmar el trabajo completo. Puedes reintentarlo.');
  }else{done=await response.json()}
  check(job);if(typeof done.text!=='string'||!done.text.trim())throw new Error(done.error||'La IA no devolvió contenido utilizable.');
  last={...done,verifiedAt:Date.now()};try{localStorage.setItem('foco_ai_usage_v1',JSON.stringify({provider:last.provider,model:last.model,usage:last.usage,maxOutputTokens:last.maxOutputTokens,quota:last.quota,quality:last.quality,verifiedAt:last.verifiedAt}))}catch{}
  view={phase:'complete',usage:done.usage||null,meta:done,error:''};emit();return done;
 }catch(error){if(current===job){view.phase='error';view.error=timedOut?'La solicitud tardó demasiado. Puedes reintentar con un apartado más breve.':error.name==='AbortError'?'Trabajo cancelado.':error.message;emit()}if(timedOut)throw new Error(view.error);throw error}
 finally{clearTimeout(timer);job.signal.removeEventListener('abort',abort);try{await reader?.cancel()}catch{}try{reader?.releaseLock()}catch{}if(own)end(job)}
}
function sourceFor(topic){return String(topic?.originalSource&&topic.generatedSource===topic.text?topic.originalSource:topic?.text||'').trim()}
function signature(value){let h=2166136261;for(let i=0;i<value.length;i++){h^=value.charCodeAt(i);h=Math.imul(h,16777619)}return value.length+':'+(h>>>0).toString(36)}
function artifact(topic,kind,text,result,source){
 const entry={id:crypto.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2),kind,title:({summary:'Resumen',outline:'Esquema',review:'Guía de repaso',structure:'Tema organizado',questions:'Preguntas nuevas'}[kind]||'Trabajo IA'),text:String(text).slice(0,120000),createdAt:Date.now(),sourceSignature:signature(source),provider:result?.provider||last?.provider||'',model:result?.model||last?.model||'',usage:result?.usage||last?.usage||null,quality:result?.quality||last?.quality||null};
 topic.aiArtifacts=[entry,...(Array.isArray(topic.aiArtifacts)?topic.aiArtifacts:[])].slice(0,12);return entry;
}
function renderMarkdown(host,text){
 host.replaceChildren();let list=null;
 const inline=(parent,value)=>{let index=0;for(const m of value.matchAll(/\*\*([^*]+)\*\*/g)){parent.appendChild(document.createTextNode(value.slice(index,m.index)));const strong=document.createElement('strong');strong.textContent=m[1];parent.appendChild(strong);index=m.index+m[0].length}parent.appendChild(document.createTextNode(value.slice(index)))};
 for(const raw of String(text||'').split('\n')){const value=raw.trim();if(!value){list=null;continue}const heading=/^(#{1,3})\s+(.+)$/.exec(value),bullet=/^[-*•]\s+(.+)$/.exec(value),ordered=/^\d+[.)]\s+(.+)$/.exec(value);
  if(bullet||ordered){const tag=ordered?'ol':'ul';if(!list||list.tagName.toLowerCase()!==tag){list=document.createElement(tag);host.appendChild(list)}const li=document.createElement('li');inline(li,(bullet||ordered)[1]);list.appendChild(li);continue}
  list=null;const el=document.createElement(heading?(heading[1].length===1?'h2':'h3'):'p');inline(el,heading?heading[2]:value);host.appendChild(el);
 }
}
function renderMeters(){
 document.querySelectorAll('[data-ai-meter]').forEach(host=>{
  if(!host.querySelector('.foco-usage-title'))host.innerHTML='<div class="foco-usage-head"><strong class="foco-usage-title">Uso de IA</strong><span class="foco-provider"></span></div><p class="foco-usage-copy"></p><div class="foco-token-track" role="progressbar" aria-label="Tokens del límite de salida"><span></span></div><p class="foco-token-count"></p><div class="foco-quota" hidden><p></p><div class="foco-token-track" role="progressbar" aria-label="Tokens disponibles por minuto"><span></span></div></div><p class="foco-quota-note"></p>';
  const meta=view.meta||last,usage=view.usage||(!current?last?.usage:null),track=host.querySelector('.foco-token-track'),fill=track.firstElementChild;
  host.querySelector('.foco-provider').textContent=meta?.provider||connection?.provider||'Sin verificar';
  host.querySelector('.foco-usage-copy').textContent=current?'Trabajo en curso · '+current.label:last?'Última respuesta completada · '+last.model:connection?.ready?'IA configurada. La conexión se verifica al completar un trabajo.':'La IA todavía no está conectada.';
  const max=Number(meta?.maxOutputTokens)||0,output=Number(usage?.outputTokens);
  if(usage&&max){track.classList.remove('indeterminate');track.setAttribute('aria-valuemin','0');track.setAttribute('aria-valuemax',String(max));track.setAttribute('aria-valuenow',String(Math.min(max,output)));fill.style.width=Math.min(100,output/max*100)+'%';host.querySelector('.foco-token-count').textContent='Salida y razonamiento: '+output.toLocaleString('es-ES')+' / '+max.toLocaleString('es-ES')+' tokens · entrada: '+Number(usage.inputTokens).toLocaleString('es-ES')}
  else{track.removeAttribute('aria-valuenow');track.classList.toggle('indeterminate',!!current);fill.style.width=current?'32%':'0%';host.querySelector('.foco-token-count').textContent=current?'El proveedor puede informar del consumo al finalizar.':'Aún no hay un recuento de tokens confirmado.'}
  const quota=meta?.quota,valid=quota&&Date.now()<(quota.resetAt||quota.observedAt+60000),box=host.querySelector('.foco-quota');box.hidden=!valid;
  if(valid){box.querySelector('p').textContent='Disponibles por minuto: '+quota.remaining.toLocaleString('es-ES')+' / '+quota.limit.toLocaleString('es-ES')+' tokens';const bar=box.querySelector('[role=progressbar]');bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax',String(quota.limit));bar.setAttribute('aria-valuenow',String(quota.remaining));bar.firstElementChild.style.width=(quota.remaining/quota.limit*100)+'%'}
  host.querySelector('.foco-quota-note').textContent=valid?'Dato del proveedor en la última respuesta. Otros usos del proyecto pueden cambiarlo.':'Cuota restante no disponible. El consumo de una tarea no indica el saldo diario del proyecto.';
  let note=host.querySelector('.foco-quality-note');if(!note){note=document.createElement('p');note.className='foco-quality-note';host.appendChild(note)}
  const quality=meta?.quality;note.hidden=!quality;note.textContent=quality?(quality.omittedBlocks?'Revisión de referencias: '+quality.omittedBlocks+' bloques apartados por falta de apoyo literal.':'Citas contrastadas con los apuntes. Revisa también la interpretación de la IA.'):'';
 });
 const el=document.getElementById('focoAiConnection');if(el)el.textContent=view.error|| (last?'Conexión verificada · '+last.provider+' · '+new Date(last.verifiedAt).toLocaleTimeString('es-ES',{hour:'2-digit',minute:'2-digit'}):connection?.ready?'Configurada: '+connection.provider+' · '+connection.model:'IA sin verificar');
}
async function health(){if(location.protocol==='file:')return;try{const r=await fetch('/api/foco',{cache:'no-store',signal:AbortSignal.timeout(8000)});if(!r.ok)throw new Error();connection=await r.json();emit()}catch{connection=null;renderMeters()}}
window.FocoAI={begin,end,cancel,check,request,sourceFor,signature,artifact,renderMarkdown,renderMeters,health,get busy(){return!!current},get current(){return current},get last(){return last},get connection(){return connection},subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn)}};
setInterval(renderMeters,5000);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',health,{once:true});else void health();
})();
