'use strict';
const number=value=>value!==null&&value!==''&&Number.isSafeInteger(Number(value))&&Number(value)>=0&&Number(value)<=10000000?Number(value):null;
function usageFor(kind,value){
 if(!value||typeof value!=='object')return null;
 const inputTokens=number(kind==='gemini'?value.promptTokenCount:value.prompt_tokens),visible=number(kind==='gemini'?value.candidatesTokenCount:value.completion_tokens);
 const reasoningTokens=number(kind==='gemini'?value.thoughtsTokenCount:value.completion_tokens_details?.reasoning_tokens)||0;
 if(inputTokens===null||visible===null)return null;
 const outputTokens=visible+(kind==='gemini'?reasoningTokens:0);
 return{inputTokens,outputTokens,reasoningTokens,totalTokens:number(kind==='gemini'?value.totalTokenCount:value.total_tokens)??inputTokens+outputTokens,reported:true};
}
function rateLimits(headers,kind){
 if(kind!=='groq')return null;
 const get=name=>{const v=headers.get(name);return v===null||v===''?null:number(v)};
 const limit=get('x-ratelimit-limit-tokens'),remaining=get('x-ratelimit-remaining-tokens');
 if(limit===null||limit<=0||remaining===null)return null;
 let seconds=0;for(const m of (headers.get('x-ratelimit-reset-tokens')||'').matchAll(/([\d.]+)(ms|h|m|s)/g))seconds+=Number(m[1])*({ms:.001,h:3600,m:60,s:1}[m[2]]);
 return{scope:'tokens-per-minute',limit,remaining:Math.min(limit,remaining),observedAt:Date.now(),resetAt:seconds>0?Date.now()+Math.min(seconds,3600)*1000:null};
}
async function consumeSSE(body,onPacket){
 const reader=body.getReader(),decoder=new TextDecoder();let buffer='',data=[];
 const line=value=>{if(value.endsWith('\r'))value=value.slice(0,-1);if(!value){if(data.length){onPacket(data.join('\n'));data=[]}return}if(value.startsWith('data:'))data.push(value.slice(5).replace(/^ /,''))};
 try{while(true){const part=await reader.read();buffer+=decoder.decode(part.value||new Uint8Array(),{stream:!part.done});if(buffer.length>1000000)throw new Error('Flujo demasiado grande.');let index;while((index=buffer.indexOf('\n'))>=0){line(buffer.slice(0,index));buffer=buffer.slice(index+1)}if(part.done)break}if(buffer)line(buffer);line('')}
 finally{try{await reader.cancel()}catch{}try{reader.releaseLock()}catch{}}
}
module.exports={consumeSSE,usageFor,rateLimits};
