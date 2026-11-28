(function(){
'use strict';
const $=id=>document.getElementById(id),AI=window.FocoAI;
const form=$('topicTutorForm'),input=$('topicTutorQuestion'),send=$('topicTutorSend'),thread=$('topicTutorThread'),status=$('topicTutorStatus'),clear=$('clearTutorChat');
let readerView='source',selectedArtifact=null,pendingChat=null,renderedTopicId=null;
function topic(){const topics=Array.isArray(state.topics)?state.topics.filter(t=>String(t.text||'').trim()):[];return topics.find(t=>t.id===selectedTopicId)||topics.find(t=>t.active)||topics[0]||null}
function prepareChat(t,source){const key=t.id+':'+AI.signature(source);if(t.readerChatKey!==key){const legacy=t.id+':'+AI.signature(source).split(':')[1];if(t.readerChatKey!==legacy)t.readerChat=[];t.readerChatKey=key}if(!Array.isArray(t.readerChat))t.readerChat=[];return t.readerChat}
function fresh(t,source){if(!(state.topics||[]).includes(t)||AI.sourceFor(t)!==source)throw new Error('Los apuntes cambiaron durante el trabajo. No se aplicará esta respuesta. Puedes volver a generarla.')}
function node(tag,text,className){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el}
function savedNotice(saved){if(saved!==true)toast(saved==='draft'?'Solo se guardó una copia de recuperación. Descarga el trabajo para conservarlo.':'El navegador no pudo guardar el trabajo. Descárgalo antes de cerrar.')}
function setup(){
 if($('focoWorkspace'))return;
 const section=node('section',undefined,'card panel foco-workspace');section.id='focoWorkspace';
 section.innerHTML='<div class="foco-workspace-head"><div><div class="kicker">TU MESA DE ESTUDIO</div><h2>Trabaja con tus apuntes</h2><p class="sub" id="focoAiConnection">Comprobando la configuración de IA…</p></div><button type="button" class="btn ghost" id="focoRefreshAI">Comprobar conexión</button></div><div class="foco-workspace-grid"><form id="focoResourceForm"><label for="focoResourceKind">¿Qué quieres preparar?</label><select id="focoResourceKind"><option value="summary">Resumen del tema</option><option value="outline">Esquema de conceptos</option><option value="review">Guía de repaso</option></select><label for="focoResourceInstructions">Cómo lo prefieres <span>(opcional)</span></label><textarea id="focoResourceInstructions" rows="2" maxlength="600" placeholder="Ej.: breve, por apartados y con preguntas al final."></textarea><div class="foco-create-actions"><button type="submit" class="btn primary" id="focoCreateResource">Crear material</button><button type="button" class="btn ghost" id="focoCancelTask" hidden>Cancelar trabajo</button></div><p class="small" id="focoResourceStatus" role="status" aria-live="polite">Los trabajos se guardan con este tema en tu navegador.</p></form><aside class="foco-usage" data-ai-meter></aside></div><div class="foco-reader-switch" role="group" aria-label="Contenido de estudio"><button type="button" data-reader-view="source">Apuntes originales</button><button type="button" data-reader-view="structured">Tema organizado</button><button type="button" data-reader-view="jobs">Trabajos IA <span id="focoArtifactCount">0</span></button><button type="button" data-reader-view="questions">Preguntas</button></div>';
 $('studyContent').before(section);
 section.querySelectorAll('[data-reader-view]').forEach(b=>b.onclick=()=>{readerView=b.dataset.readerView;renderStudy()});
 $('focoResourceForm').onsubmit=createResource;$('focoCancelTask').onclick=()=>AI.cancel();$('focoRefreshAI').onclick=()=>AI.health();
}
function renderMessages(t){
 if(!thread)return;thread.replaceChildren();const messages=t&&Array.isArray(t.readerChat)?t.readerChat:[];
 for(const message of messages.slice(-24)){const box=node('div',undefined,'topic-chat-message '+(message.role==='assistant'?'assistant':'user'));box.appendChild(node('strong',message.role==='assistant'?'FOCO':'TÚ'));const body=node('div',undefined,'foco-markdown');AI.renderMarkdown(body,message.content);box.appendChild(body);thread.appendChild(box)}
 if(pendingChat&&t?.id===pendingChat.topicId){const box=node('div',undefined,'topic-chat-message assistant');box.setAttribute('aria-busy','true');box.appendChild(node('strong','FOCO · RESPONDIENDO'));box.appendChild(node('p',pendingChat.text||'Consultando tus apuntes…'));thread.appendChild(box)}
 thread.scrollTop=thread.scrollHeight;
}
function syncBusy(){
 const t=topic(),busy=AI.busy;
 if(input)input.disabled=!t||busy;if(send)send.disabled=!t||busy||!input.value.trim();if(clear)clear.disabled=busy||!t?.readerChat?.length;
 if($('focoCreateResource'))$('focoCreateResource').disabled=!t||busy;
 if($('focoCancelTask'))$('focoCancelTask').hidden=!busy;
}
function renderStructured(host,t){
 if(!window.FOCO_ENGINE?.isStructured(t.text)){host.append(node('h2','El tema aún no está organizado'),node('p','Analiza tus apuntes desde «Temas» para crear conceptos y preguntas.'));return}
 const parsed=FOCO_ENGINE.parse(t.text);host.appendChild(node('h2',t.name||'Tema organizado'));if(parsed.summary)host.appendChild(node('p',parsed.summary));
 for(const c of parsed.concepts||[]){const section=node('section',undefined,'foco-concept');section.append(node('h3',c.name),node('p',c.def||''));if(c.evidence)section.appendChild(node('blockquote',c.evidence));host.appendChild(section)}
 for(const list of parsed.lists||[]){host.appendChild(node('h3',list.name));const items=node(list.ordered?'ol':'ul');for(const item of list.items||[])items.appendChild(node('li',item.name+(item.desc?': '+item.desc:'')));host.appendChild(items)}
 for(const comparison of parsed.comps||[]){host.appendChild(node('h3',comparison.title));for(const row of comparison.rows||[])host.appendChild(node('p',row.attr+': '+comparison.a+' — '+row.a+'; '+comparison.b+' — '+row.b))}
 for(const card of parsed.cards||[]){const details=node('details',undefined,'foco-question-preview');details.append(node('summary',card.f),node('p',card.b));host.appendChild(details)}
 if(!(parsed.concepts||[]).length)AI.renderMarkdown(host,t.text);
}
function renderJobs(host,t){
 const jobs=Array.isArray(t.aiArtifacts)?t.aiArtifacts:[];
 if(!jobs.length){host.append(node('h2','Tu próximo material, aquí'),node('p','Crea un resumen, un esquema o una guía de repaso desde el panel de arriba. También verás los temas y las preguntas que genere FOCO.'));return}
 const selected=jobs.find(x=>x.id===selectedArtifact)||jobs[0];selectedArtifact=selected.id;
 const list=node('div',undefined,'foco-artifact-list');for(const job of jobs){const b=node('button',undefined,'foco-artifact-choice');b.type='button';b.setAttribute('aria-pressed',String(job.id===selected.id));b.append(node('strong',job.title),node('small',new Date(job.createdAt).toLocaleString('es-ES',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'})));b.onclick=()=>{selectedArtifact=job.id;renderStudy()};list.appendChild(b)}host.appendChild(list);
 const head=node('div',undefined,'foco-artifact-head');head.appendChild(node('h2',selected.title));
 const download=node('button','Descargar .md','btn ghost');download.type='button';download.onclick=()=>{const blob=new Blob([selected.text],{type:'text/markdown;charset=utf-8'}),url=URL.createObjectURL(blob),a=node('a');a.href=url;a.download=(t.name||'FOCO').replace(/[^\p{L}\p{N} _-]/gu,'').slice(0,60)+' - '+selected.title+'.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};head.appendChild(download);host.appendChild(head);
 const stale=selected.sourceSignature!==AI.signature(AI.sourceFor(t));host.appendChild(node('p',(stale?'Apuntes modificados desde este trabajo · ':'')+(selected.provider||'IA')+' · '+(selected.usage?selected.usage.totalTokens.toLocaleString('es-ES')+' tokens':'consumo no informado'),'small'));
 if(selected.quality)host.appendChild(node('p',selected.quality.omittedBlocks?'Se apartaron '+selected.quality.omittedBlocks+' bloques sin apoyo literal suficiente.':'Citas contrastadas con los apuntes; revisa las interpretaciones de la IA.','small foco-quality-note'));
 const body=node('div',undefined,'foco-markdown');
 if(selected.kind==='structure')renderStructured(body,{text:selected.text,name:t.name});
 else if(selected.kind==='questions'){
  const parsed=FOCO_ENGINE.parse(selected.text),blocks=[...(parsed.cases||[]),...(parsed.qs||[]),...(parsed.tfs||[])];
  for(const block of blocks){const details=node('details',undefined,'foco-question-preview');details.append(node('summary',block.text||block.q||'Pregunta'),node('p','Respuesta: '+(block.resp||(typeof block.value==='boolean'?(block.value?'Verdadero':'Falso'):''))));if(block.why)details.appendChild(node('p',block.why));if(block.evidence)details.appendChild(node('blockquote',block.evidence));body.appendChild(details)}
  if(!blocks.length)AI.renderMarkdown(body,selected.text);
 }else AI.renderMarkdown(body,selected.text);
 host.appendChild(body);
}
function renderQuestions(host,t){
 const questions=questionsForTopic(t);host.appendChild(node('h2',questions.length+' preguntas disponibles'));
 if(!questions.length){host.appendChild(node('p','Genera preguntas desde «Temas» para empezar.'));return}
 const practice=node('button','Practicar estas preguntas','btn primary');practice.type='button';practice.onclick=()=>setView('practice');host.appendChild(practice);
 for(const q of questions.slice(0,80)){const details=node('details',undefined,'foco-question-preview');details.appendChild(node('summary',q.q||q.tfStatement||'Pregunta'));details.appendChild(node('p','Respuesta: '+correctAnswer(q)));if(q.why)details.appendChild(node('p',q.why));if(q.evidence)details.appendChild(node('blockquote',q.evidence));host.appendChild(details)}
 if(questions.length>80)host.appendChild(node('p','Mostrando las primeras 80 preguntas. El banco completo está disponible para practicar.','small'));
}
function renderStudy(){
 setup();const t=topic(),source=AI.sourceFor(t),content=$('studyContent');if(!content)return;
 if(input&&renderedTopicId!==(t?.id||null)){input.value=t?.readerDraft||'';renderedTopicId=t?.id||null}
 $('study-title').textContent=t?.name||'Lee tu tema con calma';$('studyIntro').textContent=t?'Consulta tus apuntes, crea material de repaso y resuelve dudas con FOCO.':'Añade tus apuntes en «Temas» para empezar.';
 $('studyKicker').textContent='ESTUDIO Y TRABAJOS';$('studyBankCount').textContent=(t?questionsForTopic(t).length:0)+' preguntas disponibles';$('studyBankState').textContent=t?.active?'Tema activo en tus exámenes.':'';
 const article=node('section',undefined,'study-section topic-reader');
 if(!t){article.append(node('h2','Todavía no hay un tema para leer'),node('p','Sube tus apuntes desde «Temas».'));const add=node('button','Subir tema','btn primary');add.type='button';add.onclick=()=>setView('material');article.appendChild(add)}
 else{
  prepareChat(t,source);if(readerView==='structured')renderStructured(article,t);else if(readerView==='jobs')renderJobs(article,t);else if(readerView==='questions')renderQuestions(article,t);else{article.appendChild(node('h2','Apuntes originales'));const body=node('div',undefined,'foco-markdown');AI.renderMarkdown(body,source);article.appendChild(body)}
 }
 content.replaceChildren(article);$('focoArtifactCount').textContent=String(t?.aiArtifacts?.length||0);
 $('focoWorkspace').querySelectorAll('[data-reader-view]').forEach(b=>b.setAttribute('aria-pressed',String(readerView===b.dataset.readerView)));
 renderMessages(t);syncBusy();AI.renderMeters();
}
async function createResource(event){
 event.preventDefault();const t=topic(),source=AI.sourceFor(t);if(!t||!source)return;
 const output=$('focoResourceStatus');let job;
 try{
  if(location.protocol==='file:')throw new Error('Abre FOCO desde su web para usar la IA.');
  job=AI.begin('Crear material de estudio');output.textContent='Preparando el material…';
  const kind=$('focoResourceKind').value,result=await AI.request({action:'resource',kind,topic:source,instructions:$('focoResourceInstructions').value},{job,onUpdate:update=>{output.textContent=update.characters?'Recibiendo el material · '+update.characters.toLocaleString('es-ES')+' caracteres':'La IA está trabajando…'}});
  AI.check(job);fresh(t,source);const entry=AI.artifact(t,kind,result.text,result,source);savedNotice(persist());
  if(topic()?.id===t.id){selectedArtifact=entry.id;readerView='jobs';output.textContent='Material completado. Puedes leerlo y descargarlo abajo.';renderStudy()}else output.textContent='Material guardado en «'+t.name+'». Abre ese tema para verlo.';
 }catch(error){output.textContent=error.name==='AbortError'?'Trabajo cancelado.':error.message}
 finally{if(job)AI.end(job);syncBusy()}
}
async function ask(event){
 event.preventDefault();const question=String(input?.value||'').trim(),t=topic(),source=AI.sourceFor(t);if(!question||!t||!source||AI.busy)return;
 let job,messages,userMessage;
 try{
  if(location.protocol==='file:')throw new Error('Abre FOCO desde su web para preguntar a la IA.');
  job=AI.begin('Resolver una duda');messages=prepareChat(t,source);const history=messages.slice(-8).map(m=>({role:m.role,content:m.content}));userMessage={role:'user',content:question};messages.push(userMessage);pendingChat={topicId:t.id,text:''};renderMessages(t);status.textContent='FOCO está consultando tus apuntes…';status.className='small loading';
  const result=await AI.request({action:'ask',topic:source,question,history},{job,onUpdate:update=>{if(pendingChat){pendingChat.text=update.preview;if(topic()?.id===t.id)renderMessages(t)}}});
  AI.check(job);fresh(t,source);if(t.readerChat!==messages)throw new Error('La conversación cambió. Vuelve a enviar tu duda.');
  messages.push({role:'assistant',content:result.text});while(messages.length>40)messages.shift();t.readerDraft='';savedNotice(persist());if(topic()?.id===t.id)input.value='';status.textContent=topic()?.id===t.id?'Respuesta basada en tus apuntes.':'Respuesta guardada en «'+t.name+'».';status.className='small';
 }catch(error){if(messages&&userMessage){const index=messages.indexOf(userMessage);if(index>=0)messages.splice(index,1)}status.textContent=error.name==='AbortError'?'Consulta cancelada.':error.message;status.className='small error'}
 finally{pendingChat=null;if(job)AI.end(job);renderMessages(topic());syncBusy()}
}
const baseOverview=updateStudyOverview;updateStudyOverview=function(){baseOverview.apply(this,arguments);renderStudy()};
if($('copyStudyBtn'))$('copyStudyBtn').onclick=async()=>{const source=AI.sourceFor(topic());if(!source)return;try{await navigator.clipboard.writeText(source);toast('Apuntes originales copiados.')}catch{toast('No se pudo copiar. Puedes descargarlos desde Temas.')}};
if(input)input.addEventListener('input',()=>{const t=topic();if(t)t.readerDraft=input.value.slice(0,1200);syncBusy()});
if(clear)clear.onclick=()=>{const t=topic();if(!t||AI.busy)return;if(!confirm('¿Borrar la conversación de este tema? Esta acción no se puede deshacer.'))return;t.readerChat=[];t.readerChatKey=t.id+':'+AI.signature(AI.sourceFor(t));savedNotice(persist());renderMessages(t);syncBusy()};
if(form)form.addEventListener('submit',ask);
AI.subscribe(syncBusy);window.addEventListener('foco:artifacts-changed',()=>renderStudy());
window.addEventListener('foco:show-latest-artifact',()=>{readerView='jobs';selectedArtifact=null;renderStudy()});
renderStudy();
})();