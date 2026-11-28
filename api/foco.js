'use strict';
const {createPrompt}=require('../lib/foco-prompts.cjs');
const {consumeSSE,usageFor,rateLimits}=require('../lib/foco-stream.cjs');
const {groundStructured,checkResourceQuotes}=require('../lib/foco-grounding.cjs');
const windows=new Map(),inFlight=new Set();
const WINDOW=300000,MAX_BODY=240000,MAX_SOURCE=60000;
const LIMITS={gemini:{structure:13000,questions:6500,ask:2200,resource:5000},groq:{structure:4096,questions:3000,ask:1200,resource:2200}};
function provider(){
 const gemini=String(process.env.GEMINI_API_KEY||'').trim(),groq=String(process.env.GROQ_API_KEY||'').trim();
 if(gemini)return{kind:'gemini',name:'Google Gemini',key:gemini,model:process.env.GEMINI_MODEL||'gemini-3.8-flash'};
 if(groq)return{kind:'groq',name:'Groq',key:groq,model:process.env.GROQ_MODEL||'openai/gpt-oss-120b'};
 return null;
}
function error(res,status,message,code='REQUEST_ERROR',retry){
 res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');
 if(retry)res.setHeader('Retry-After',String(retry));
 return res.end(JSON.stringify({error:message,code,retryAfter:retry||null}));
}
function allowedOrigin(req){
 const raw=req.headers.origin,host=String(req.headers.host||'').toLowerCase();
 if(!raw||!host||req.headers['sec-fetch-site']==='cross-site')return false;
 try{const url=new URL(raw);return url.host.toLowerCase()===host&&!url.username&&!url.password&&url.pathname==='/'&&(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname))}catch{return false}
}
async function bodyFor(req){
 if(req.body!==undefined){
  const raw=typeof req.body==='string'?req.body:JSON.stringify(req.body);
  if(Buffer.byteLength(raw||'')>MAX_BODY)throw Object.assign(new Error('La solicitud es demasiado grande.'),{status:413});
  const parsed=typeof req.body==='string'?JSON.parse(raw):req.body;
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('Solicitud inválida.');
  return parsed;
 }
 let bytes=0;const chunks=[];
 for await(const chunk of req){bytes+=Buffer.byteLength(chunk);if(bytes>MAX_BODY)throw Object.assign(new Error('La solicitud es demasiado grande.'),{status:413});chunks.push(Buffer.from(chunk))}
 const parsed=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error('Solicitud inválida.');
 return parsed;
}
function takeSlot(req){
 const now=Date.now(),ip=String(req.headers['x-vercel-forwarded-for']||req.headers['x-forwarded-for']||req.socket?.remoteAddress||'unknown').split(',')[0].trim().slice(0,100);
 for(const [key,entries] of windows)if(!entries.some(t=>now-t<WINDOW))windows.delete(key);
 const recent=(windows.get(ip)||[]).filter(t=>now-t<WINDOW);
 if(recent.length>=10)return{error:'Espera unos minutos antes de enviar más trabajos.',retry:Math.max(1,Math.ceil((recent[0]+WINDOW-now)/1000))};
 if(inFlight.has(ip))return{error:'Ya hay una tarea de IA en marcha. Termínala o cancélala antes de empezar otra.',retry:5};
 if(inFlight.size>=6)return{error:'FOCO está ocupado. Vuelve a intentarlo en unos segundos.',retry:10};
 if(windows.size>=2000&&!windows.has(ip))windows.delete(windows.keys().next().value);
 windows.set(ip,[...recent,now]);inFlight.add(ip);return{release:()=>inFlight.delete(ip)};
}
function upstreamError(status,name){
 if(status===401||status===403)return'La conexión de '+name+' necesita que el propietario revise la clave y sus permisos.';
 if(status===429)return name+' ha alcanzado un límite temporal de solicitudes o tokens. Espera a que se renueve; si el tema es largo, divídelo en apartados. No se ha confirmado que sea un límite diario.';
 if(status===404)return'El modelo configurado no está disponible. El propietario debe revisar el modelo de '+name+'.';
 if(status===400)return name+' no pudo aceptar esta solicitud. Prueba un tema más breve o revisa la configuración del modelo.';
 return name+' no pudo completar el trabajo ahora. Tus apuntes se conservan; vuelve a intentarlo más tarde.';
}
module.exports=async function foco(req,res){
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
 const p=provider();
 if(req.method==='GET'){
  res.setHeader('Content-Type','application/json; charset=utf-8');res.statusCode=200;
  return res.end(JSON.stringify({ready:!!p,configured:!!p,verified:false,provider:p?.name||null,model:p?.model||null,limits:{sourceCharacters:MAX_SOURCE,outputTokens:p?LIMITS[p.kind]:null},quotaAvailable:false}));
 }
 if(req.method!=='POST'){res.setHeader('Allow','GET, POST');return error(res,405,'Método no permitido.')}
 if(!allowedOrigin(req))return error(res,403,'Abre FOCO y envía la solicitud desde su web.','ORIGIN');
 if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return error(res,415,'Envía la solicitud en formato JSON.');
 let payload;try{payload=await bodyFor(req)}catch(e){return error(res,e.status||400,e.status===413?e.message:'No se pudo leer la solicitud JSON.')}
 const action=payload.action;
 if(!['structure','questions','ask','resource'].includes(action))return error(res,400,'Acción de IA no reconocida.');
 if(action==='resource'&&!['summary','outline','review'].includes(payload.kind))return error(res,400,'Tipo de material no reconocido.');
 const text=String(action==='structure'?payload.source||'':payload.topic||'').trim();
 if(text.length<(action==='ask'?20:80))return error(res,400,'Añade más contenido a tus apuntes antes de pedir este trabajo.');
 if(text.length>MAX_SOURCE||String(payload.originalSource||'').length>MAX_SOURCE)return error(res,413,'El tema supera 60.000 caracteres. Divídelo en varios temas; no recortamos tus apuntes automáticamente.','SOURCE_LIMIT');
 const question=String(payload.question||'').trim();
 if(action==='ask'&&(question.length<3||question.length>1200))return error(res,400,'Escribe una duda de entre 3 y 1.200 caracteres.');
 if(!p)return error(res,503,'La IA todavía no está configurada. El propietario debe conectar Gemini o Groq en Vercel.','NOT_CONFIGURED');
 if(!/^[a-z\d._/-]{1,100}$/i.test(p.model))return error(res,503,'El nombre del modelo configurado no es válido.');
 const slot=takeSlot(req);if(slot.error)return error(res,429,slot.error,'RATE_LIMIT',slot.retry);
 const controller=new AbortController();let timedOut=false;
 const timeout=setTimeout(()=>{timedOut=true;controller.abort()},52000);
 const onClose=()=>{if(!res.writableEnded)controller.abort()};res.on('close',onClose);
 const sse=String(req.headers.accept||'').includes('text/event-stream');let started=false,raw='',usage=null,finish=null;
 const event=(type,data)=>{if(!res.destroyed&&!res.writableEnded)res.write('event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n')};
 try{
  const prompt=createPrompt(payload,text),maxOutputTokens=LIMITS[p.kind][action];
  const url=p.kind==='gemini'?'https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(p.model)+':streamGenerateContent?alt=sse':'https://api.groq.com/openai/v1/chat/completions';
  const requestBody=p.kind==='gemini'?{
   systemInstruction:{parts:[{text:prompt.system}]},contents:[{role:'user',parts:[{text:prompt.user}]}],
   generationConfig:{responseMimeType:'application/json',responseSchema:{type:'OBJECT',properties:{text:{type:'STRING'}},required:['text']},maxOutputTokens,thinkingConfig:{thinkingLevel:'low'}}
  }:{model:p.model,stream:true,stream_options:{include_usage:true},max_completion_tokens:maxOutputTokens,temperature:.25,...(p.model.startsWith('openai/gpt-oss')?{reasoning_effort:'low',include_reasoning:false}:{}),response_format:{type:'json_object'},messages:[{role:'system',content:prompt.system},{role:'user',content:prompt.user}]};
  const upstream=await fetch(url,{method:'POST',headers:p.kind==='gemini'?{'x-goog-api-key':p.key,'Content-Type':'application/json'}:{Authorization:'Bearer '+p.key,'Content-Type':'application/json'},body:JSON.stringify(requestBody),signal:controller.signal});
  if(!upstream.ok){const retry=Math.min(86400,Math.max(1,Number(upstream.headers.get('retry-after'))||60));try{await upstream.body?.cancel()}catch{}return error(res,[400,401,403,404,429].includes(upstream.status)?upstream.status:502,upstreamError(upstream.status,p.name),'PROVIDER_ERROR',upstream.status===429?retry:null)}
  if(!upstream.body)throw new Error('Sin flujo de respuesta.');
  const quota=rateLimits(upstream.headers,p.kind),meta={provider:p.name,model:p.model,maxOutputTokens,action,quota};
  if(sse){res.statusCode=200;res.setHeader('Content-Type','text/event-stream; charset=utf-8');res.setHeader('X-Accel-Buffering','no');res.flushHeaders?.();started=true;event('meta',meta)}
  await consumeSSE(upstream.body,data=>{
   if(data==='[DONE]')return;
   let packet;try{packet=JSON.parse(data)}catch{throw new Error('Fragmento inválido.')}
   if(packet.error)throw new Error('Respuesta interrumpida.');
   const nextUsage=usageFor(p.kind,p.kind==='gemini'?packet.usageMetadata:packet.usage||packet.x_groq?.usage);
   if(nextUsage){usage=nextUsage;if(sse)event('usage',usage)}
   let delta='';
   if(p.kind==='gemini'){
    if(packet.promptFeedback?.blockReason)throw Object.assign(new Error('La IA no pudo responder a este material. Revisa el contenido.'),{code:'BLOCKED'});
    const candidate=packet.candidates?.[0];if(candidate?.finishReason)finish=candidate.finishReason;
    delta=(candidate?.content?.parts||[]).filter(part=>part.thought!==true&&typeof part.text==='string').map(part=>part.text).join('');
   }else{const choice=packet.choices?.[0];if(choice?.finish_reason)finish=choice.finish_reason;delta=typeof choice?.delta?.content==='string'?choice.delta.content:''}
   raw+=delta;if(raw.length>240000)throw new Error('Respuesta demasiado grande.');
   if(delta&&sse)event('delta',{text:delta});
  });
  if(controller.signal.aborted)throw Object.assign(new Error('Cancelada.'),{name:'AbortError'});
  if(['MAX_TOKENS','length','CONTINUATION'].includes(finish))throw Object.assign(new Error('La IA alcanzó el límite de salida. Divide el tema o pide un trabajo más breve. No se aplicará una respuesta incompleta.'),{code:'OUTPUT_LIMIT'});
  if(!['STOP','stop'].includes(finish))throw new Error('Final incompleto.');
  let parsed;try{parsed=JSON.parse(raw)}catch{throw new Error('Formato inválido.')}
  if(typeof parsed.text!=='string'||!parsed.text.trim())throw new Error('Sin contenido.');
  const checked=['structure','questions'].includes(action)?groundStructured(parsed.text,String(payload.originalSource||text),action):action==='resource'?checkResourceQuotes(parsed.text.trim(),text):{text:parsed.text.trim(),quality:null};
  const result={...checked,...meta,usage,finishReason:finish};
  if(sse){event('done',result);res.end()}else{res.statusCode=200;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(result))}
 }catch(e){
  if(res.destroyed||res.writableEnded)return;
  const message=timedOut?'La IA tardó más de 52 segundos. No se aplicó una respuesta incompleta; puedes reintentar con un apartado más breve.':e.name==='AbortError'?'Solicitud cancelada.':['OUTPUT_LIMIT','BLOCKED','GROUNDING'].includes(e.code)?e.message:'No se pudo completar la respuesta de la IA. Tus apuntes se conservan; vuelve a intentarlo.';
  if(started){event('error',{error:message,code:timedOut?'TIMEOUT':e.code||'STREAM_ERROR'});res.end()}else error(res,timedOut?504:502,message,timedOut?'TIMEOUT':'UPSTREAM_ERROR');
 }finally{clearTimeout(timeout);res.removeListener?.('close',onClose);slot.release();controller.abort()}
};

