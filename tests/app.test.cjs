const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto'),path=require('node:path');
const root=path.join(__dirname,'..'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
test('late generation results cannot overwrite edited, deleted or unsaved notes',()=>{
 const start=html.indexOf('function stillRelevant('),end=html.indexOf('function parseBlock(',start),code=html.slice(start,end);
 const topic={id:'test',text:'Apuntes originales'},context={FocoAI:{check(){}},generationJob:{},state:{topics:[topic]},currentTopic:()=>topic,materialEditor:{value:'Apuntes originales'}};
 vm.createContext(context);vm.runInContext(code,context);context.stillRelevant(topic,topic.text);
 context.materialEditor.value='Cambio sin guardar';assert.throws(()=>context.stillRelevant(topic,topic.text),/cambiaron/);
 context.materialEditor.value=topic.text;topic.text='Cambio guardado';assert.throws(()=>context.stillRelevant(topic,'Apuntes originales'),/cambiaron/);
 context.state.topics=[];assert.throws(()=>context.stillRelevant(topic,topic.text),/cambiaron/);
});
test('published inline scripts match the security policy and source files parse',()=>{
 const built=fs.readFileSync(path.join(root,'dist/index.html'),'utf8');
 const meta=built.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
 for(const match of built.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi)){
  const hash=crypto.createHash('sha256').update(match[1]).digest('base64');assert(meta.includes("'sha256-"+hash+"'"));new vm.Script(match[1]);
 }
 assert(meta.includes("connect-src 'self'"));assert(!meta.includes('unsafe-eval'));
 assert(!built.includes('currentTopic().bankKey'));assert(!built.includes('&&qText)'));
});
