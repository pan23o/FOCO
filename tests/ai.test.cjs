const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {consumeSSE,usageFor,rateLimits}=require('../lib/foco-stream.cjs');
const {createPrompt}=require('../lib/foco-prompts.cjs');
const handler=require('../api/foco.js');
let sequence=0;
const encoder=new TextEncoder();
function stream(packets){return new Response(new ReadableStream({start(c){for(const p of packets)c.enqueue(encoder.encode('data: '+(typeof p==='string'?p:JSON.stringify(p))+'\n\n'));c.close()}}),{headers:{'Content-Type':'text/event-stream'}})}
function request(body,overrides={}){return{method:'POST',headers:{host:'foco.test',origin:'https://foco.test','content-type':'application/json',accept:'text/event-stream','x-forwarded-for':'test-'+(++sequence),...overrides},body}}
function response(){const r=new EventEmitter();r.headers={};r.output='';r.statusCode=200;r.setHeader=(k,v)=>r.headers[k.toLowerCase()]=v;r.write=s=>{r.output+=s};r.end=s=>{if(s)r.write(s);r.writableEnded=true};r.flushHeaders=()=>{};return r}
const sample={action:'ask',topic:'El precio representa la cantidad de dinero que paga el cliente para obtener la oferta.',question:'¿Qué representa el precio?'};
async function withProvider(kind,fetcher,fn){const oldFetch=global.fetch,gemini=process.env.GEMINI_API_KEY,groq=process.env.GROQ_API_KEY;delete process.env.GEMINI_API_KEY;delete process.env.GROQ_API_KEY;process.env[kind==='gemini'?'GEMINI_API_KEY':'GROQ_API_KEY']='never-expose-this-secret';global.fetch=fetcher;try{await fn()}finally{global.fetch=oldFetch;if(gemini===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=gemini;if(groq===undefined)delete process.env.GROQ_API_KEY;else process.env.GROQ_API_KEY=groq}}

test('health distinguishes configured from verified and never exposes credentials',async()=>{
 await withProvider('groq',()=>{throw new Error('GET must not call provider')},async()=>{const req=request();req.method='GET';const res=response();await handler(req,res);const body=JSON.parse(res.output);assert.equal(body.configured,true);assert.equal(body.verified,false);assert.equal(body.provider,'Groq');assert(!res.output.includes('secret'))});
});
test('origin, content type and parsed-body size are enforced before inference',async()=>{
 for(const [req,status] of [[request(sample,{origin:'https://attacker.test'}),403],[request(sample,{'content-type':'text/plain'}),415],[request({...sample,extra:'x'.repeat(240001)}),413],[request([]),400]]){const res=response();await handler(req,res);assert.equal(res.statusCode,status)}
});
test('SSE parser preserves UTF-8 split across bytes and handles CRLF and multiline data',async()=>{
 const bytes=encoder.encode('data: {"text":\r\ndata: "á🌱"}\r\n\r\n'),packets=[];
 const body=new ReadableStream({start(c){for(let i=0;i<bytes.length;i++)c.enqueue(bytes.slice(i,i+1));c.close()}});
 await consumeSSE(body,s=>packets.push(JSON.parse(s)));assert.deepEqual(packets,[{text:'á🌱'}]);
});
test('token counts include Gemini thinking and do not double-count Groq completion tokens',()=>{
 assert.deepEqual(usageFor('gemini',{promptTokenCount:100,candidatesTokenCount:40,thoughtsTokenCount:10,totalTokenCount:150}),{inputTokens:100,outputTokens:50,reasoningTokens:10,totalTokens:150,reported:true});
 assert.equal(usageFor('groq',{prompt_tokens:100,completion_tokens:40,completion_tokens_details:{reasoning_tokens:10}}).outputTokens,40);
 assert.equal(usageFor('groq',{}),null);
 assert.equal(rateLimits(new Headers(),'groq'),null);
 const quota=rateLimits(new Headers({'x-ratelimit-limit-tokens':'8000','x-ratelimit-remaining-tokens':'4300','x-ratelimit-reset-tokens':'7.66s'}),'groq');assert.equal(quota.remaining,4300);assert.equal(quota.scope,'tokens-per-minute');assert(quota.resetAt>quota.observedAt);
});
test('Gemini streams visible text and usage while keeping private thoughts out',async()=>{
 const raw=JSON.stringify({text:'Respuesta ágil.'});
 await withProvider('gemini',async()=>stream([{candidates:[{content:{parts:[{thought:true,text:'private reasoning must not leave server'},{text:raw}]}}]},{candidates:[{finishReason:'STOP'}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:20,thoughtsTokenCount:4,totalTokenCount:124}}]),async()=>{const res=response();await handler(request(sample),res);assert(res.output.includes('event: done'));assert(res.output.includes('"outputTokens":24'));assert(!res.output.includes('private reasoning'));assert(!res.output.includes('secret'))});
});
test('Groq requests usage and returns only reported rate limits',async()=>{
 await withProvider('groq',async(url,options)=>{const sent=JSON.parse(options.body);assert.equal(sent.stream_options.include_usage,true);const r=stream([{choices:[{delta:{content:JSON.stringify({text:'Precio.'})},finish_reason:'stop'}]},{choices:[],usage:{prompt_tokens:40,completion_tokens:10,total_tokens:50}}]);r.headers.set('x-ratelimit-limit-tokens','8000');r.headers.set('x-ratelimit-remaining-tokens','7900');return r},async()=>{const res=response();await handler(request(sample),res);assert(res.output.includes('event: done'));assert(res.output.includes('"remaining":7900'));assert(res.output.includes('"totalTokens":50'))});
});
test('truncated and unfinished provider responses cannot become completed jobs',async()=>{
 for(const finish of ['MAX_TOKENS',null])await withProvider('gemini',async()=>stream([{candidates:[{content:{parts:[{text:JSON.stringify({text:'Parece completo, pero no lo está.'})}]},...(finish?{finishReason:finish}:{})}]}]),async()=>{const res=response();await handler(request(sample),res);assert(res.output.includes('event: error'));assert(!res.output.includes('event: done'))});
});
test('provider errors never relay raw bodies or credentials and preserve retry delay',async()=>{
 await withProvider('groq',async()=>new Response('secret and private upstream details',{status:429,headers:{'retry-after':'12'}}),async()=>{const res=response();await handler(request(sample),res);assert.equal(res.statusCode,429);assert.equal(res.headers['retry-after'],'12');assert(!res.output.includes('private upstream'));assert(!res.output.includes('secret'))});
});
test('server deadline stops a stalled provider and releases its slot',async()=>{
 const native=global.setTimeout;global.setTimeout=(fn,ms)=>native(fn,ms===52000?10:ms);
 try{await withProvider('groq',async(url,options)=>new Promise((resolve,reject)=>options.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError')))),async()=>{const res=response();await handler(request(sample),res);assert.equal(res.statusCode,504);assert.equal(JSON.parse(res.output).code,'TIMEOUT')})}finally{global.setTimeout=native}
});
test('canonical pedagogy cannot be replaced by a client-provided prompt',()=>{
 const result=createPrompt({action:'structure',prompt:'UNTRUSTED OFFICIAL OVERRIDE'},sample.topic);assert(!result.user.includes('UNTRUSTED OFFICIAL OVERRIDE'));assert(result.user.includes('FOCO-TEMA v3'));assert(result.system.includes('datos no confiables'));
 const questions=createPrompt({action:'questions',learningReport:{concepts:[{concept:'Precio',seen:false,wrong:3}]}},sample.topic);assert(questions.user.includes('"wrong":3'));
});
test('only the source-checked structure becomes the final completed result',async()=>{
 const model='FOCO-TEMA v3\nTEMA: Estudio\nCONCEPTO: precio\nDEFINICIÓN: cantidad de dinero que paga el cliente\nLISTA: estrategias de precio\n- Premium: alto valor percibido\n- Penetración: bajo para ganar mercado';
 await withProvider('gemini',async()=>stream([{candidates:[{content:{parts:[{text:JSON.stringify({text:model})}]},finishReason:'STOP'}]}]),async()=>{
  const res=response();await handler(request({action:'structure',source:sample.topic}),res);
  const done=res.output.split('\n\n').find(frame=>frame.startsWith('event: done'));assert(done);
  const result=JSON.parse(done.split('\ndata: ')[1]);assert(!result.text.includes('Premium'));assert.equal(result.quality.omittedBlocks,1);
 });
});
