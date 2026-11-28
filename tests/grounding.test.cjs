const {test}=require('node:test'),assert=require('node:assert/strict');
const {groundStructured,checkResourceQuotes}=require('../lib/foco-grounding.cjs');
const source='El precio es la cantidad de dinero que paga el cliente. La distribución establece los canales para llevar la oferta al cliente.';
test('unsupported classifications cannot enter an organized topic',()=>{
 const model='FOCO-TEMA v3\nTEMA: Estudio\nCONCEPTO: precio\nDEFINICIÓN: cantidad de dinero que paga el cliente\nLISTA: estrategias de precio\n- Premium: alto valor percibido\n- Penetración: bajo para ganar mercado\nFIN DEL TEMA';
 const result=groundStructured(model,source,'structure');assert(result.text.includes('CONCEPTO: precio'));assert(!result.text.includes('Premium'));assert.equal(result.quality.omittedBlocks,1);
});
test('invented definitions and evidence do not become accepted study facts',()=>{
 assert.throws(()=>groundStructured('CONCEPTO: precio\nDEFINICIÓN: una estrategia para aumentar beneficios',source,'structure'),{code:'GROUNDING'});
 assert.throws(()=>groundStructured('VF: El precio siempre es alto | V | Por su valor | Los precios premium son altos',source,'questions'),{code:'GROUNDING'});
 assert.throws(()=>groundStructured('CONCEPTO: precio\nDEFINICIÓN: una actitud negativa hacia otra persona','El desprecio es una actitud negativa hacia otra persona.','structure'),{code:'GROUNDING'});
});
test('supported definitions, comparisons and literal evidence remain usable',()=>{
 const result=groundStructured('FOCO-TEMA v3\nTEMA: Preguntas\nVF: El precio indica la cantidad de dinero que paga el cliente. | V | Está definido en los apuntes. | El precio es la cantidad de dinero que paga el cliente.',source,'questions');
 assert(result.text.includes('VF:'));assert.equal(result.quality.omittedBlocks,0);
});
test('study resources require actual source quotations, not invented references',()=>{
 assert.throws(()=>checkResourceQuotes('Un resumen sin referencias.',source),{code:'GROUNDING'});
 assert.throws(()=>checkResourceQuotes('«Los precios premium aumentan el valor percibido».',source),{code:'GROUNDING'});
 assert.equal(checkResourceQuotes('El precio indica el importe. Evidencia: «El precio es la cantidad de dinero que paga el cliente».',source).quality.checkedQuotes,1);
});
