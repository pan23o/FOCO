const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const code=fs.readFileSync(require('node:path').join(__dirname,'../foco-ai-client.js'),'utf8');
function client(fetch){const window={dispatchEvent(){}};vm.runInNewContext(code,{window,document:{querySelectorAll:()=>[],getElementById:()=>null,readyState:'loading',addEventListener(){}},localStorage:{getItem:()=>null,setItem(){}},fetch,AbortController,DOMException,TextDecoder,TextEncoder,crypto:require('node:crypto').webcrypto,CustomEvent:class{},setTimeout,clearTimeout,setInterval:()=>0,console,location:{protocol:'https:'}});return window.FocoAI}
function stream(text){return new Response(text,{headers:{'Content-Type':'text/event-stream'}})}
test('one shared operation prevents overlapping jobs and aborts before a new request',async()=>{
 let calls=0;const ai=client(async()=>{calls++;return stream('')});const job=ai.begin('Trabajo de prueba');assert.throws(()=>ai.begin('Otra tarea'),/marcha/);ai.cancel();await assert.rejects(ai.request({action:'ask'},{job}),{name:'AbortError'});assert.equal(calls,0);ai.end(job);assert.equal(ai.busy,false);
});
test('a closed stream without terminal confirmation is not saved as success',async()=>{
 const ai=client(async()=>stream('event: delta\ndata: {"text":"{\\"text\\":\\"fragmento"}\n\n'));
 await assert.rejects(ai.request({action:'ask'}),/cerró antes/);assert.equal(ai.last,null);assert.equal(ai.busy,false);
});
test('cancellation during streaming cannot save a late result or overlap another job',async()=>{
 let started;
 const receiving=new Promise(resolve=>{started=resolve});
 const ai=client(async(url,options)=>new Response(new ReadableStream({start(controller){options.signal.addEventListener('abort',()=>controller.error(new DOMException('cancelled','AbortError')));started()}}),{headers:{'Content-Type':'text/event-stream'}}));
 const promise=ai.request({action:'ask'});await receiving;ai.cancel();assert.throws(()=>ai.begin('Otra tarea'),/marcha/);await assert.rejects(promise,{name:'AbortError'});assert.equal(ai.last,null);assert.equal(ai.busy,false);
});
test('streaming errors after headers remain failures and release the shared job',async()=>{
 const ai=client(async()=>stream('event: meta\ndata: {"provider":"Groq"}\n\nevent: error\ndata: {"error":"Límite de salida","code":"OUTPUT_LIMIT"}\n\n'));
 await assert.rejects(ai.request({action:'ask'}),/Límite de salida/);assert.equal(ai.last,null);assert.equal(ai.busy,false);
});
test('completed work preserves reported usage and never estimates unknown quotas',async()=>{
 const result={text:'Respuesta final.',provider:'Groq',model:'openai/gpt-oss-120b',maxOutputTokens:1200,quota:null,usage:{inputTokens:20,outputTokens:10,totalTokens:30},finishReason:'stop'};
 const ai=client(async()=>stream('event: done\ndata: '+JSON.stringify(result)+'\n\n'));
 const actual=await ai.request({action:'ask'});assert.equal(actual.text,result.text);assert.equal(ai.last.usage.totalTokens,30);assert.equal(ai.last.quota,null);assert.equal(ai.busy,false);
});
test('artifacts retain source identity and keep a bounded history',()=>{
 const ai=client(()=>{}),topic={text:'Apuntes de prueba'};for(let i=0;i<15;i++)ai.artifact(topic,'summary','Resumen '+i,{provider:'Groq'},topic.text);
 assert.equal(topic.aiArtifacts.length,12);assert.equal(topic.aiArtifacts[0].text,'Resumen 14');assert.notEqual(ai.signature(topic.text),ai.signature('Apuntes editados'));
});
