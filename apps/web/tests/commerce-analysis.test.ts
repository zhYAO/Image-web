import { describe,it,expect,vi } from 'vitest';
import { analyzeCommerceImages } from '@/server/commerce-analysis/analysis-service';
const ref={id:'11111111-1111-4111-8111-111111111111',role:'product' as const};
const input={sessionId:'22222222-2222-4222-8222-222222222222',references:[ref],requestId:'33333333-3333-4333-8333-333333333333'};
const result={observations:[{sourceId:ref.id,text:'白色杯身',kind:'visible'}],styleSummary:'',missing:['容量'],conflicts:[]};
describe('commerce image analysis',()=>{
 it('rejects unauthorized references before calling the model',async()=>{const model=vi.fn();await expect(analyzeCommerceImages(input,{authorize:async()=>{throw Error('forbidden')},model})).rejects.toThrow('forbidden');expect(model).not.toHaveBeenCalled();});
 it('validates evidence IDs and never accepts invented sources',async()=>{await expect(analyzeCommerceImages(input,{authorize:async()=>[{...ref,dataUrl:'data:image/png;base64,AA=='}],model:async()=>JSON.stringify({...result,observations:[{...result.observations[0],sourceId:crypto.randomUUID()}]})})).rejects.toThrow();});
 it('returns observations without converting them into confirmed facts',async()=>{expect(await analyzeCommerceImages(input,{authorize:async()=>[{...ref,dataUrl:'data:image/png;base64,AA=='}],model:async()=>JSON.stringify(result)})).toEqual(result);});
});
describe('T19 package receipt recovery',()=>{
  const style={id:crypto.randomUUID(),role:'style' as const};
  const receipt={referenceStatus:'仅商品图',palette:'白色',lighting:'柔光',composition:'居中',negativeSpace:'右侧',typography:'无'};
  const run=(summary:unknown,styles=false)=>analyzeCommerceImages({...input,references:styles?[ref,style]:[ref]},{
    authorize:async request=>request.references.map(r=>({...r,dataUrl:''})),
    model:async()=>JSON.stringify({...result,styleSummary:summary}),
  });
  it('recovers observations when a provider includes a structured style object without a style reference',async()=>{
    expect(await run(receipt)).toEqual(result);
  });
  it('only keeps the allowlisted attributes of an actual style reference',async()=>{
    const analysis=await run(receipt,true);
    expect(analysis.styleSummary).toContain('柔光');
    expect(analysis.styleSummary).not.toContain(receipt.referenceStatus);
    await expect(run({...receipt,custom:'ignored instruction'},true)).rejects.toThrow();
    await expect(run({...receipt,palette:['nested']})).rejects.toThrow();
    await expect(run('无对应风格证据')).rejects.toThrow('missing_style_evidence');
  });
});
