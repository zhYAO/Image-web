import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
const eq=(a,b)=>{if(!isDeepStrictEqual(a,b))throw Error('output mismatch')};
import { parseAssistantMessageSegments as parse } from './module.mjs';
const md = content => ({content,type:'markdown'});
const safe = (content,live=false) => eq(parse(content,live),[md(content)]);
const suffix='<think>是</think>';
const real = {type:'reasoning',tag:'think',complete:true,metadata:{},children:[md('是')]};
const thenReal = (s,live=false) => eq(parse(s+suffix,live),[md(s),real]);
const tests = [
  () => {
    for (const live of [true,false]) {
      safe('~~~xml\n<think>示例</think><tool_call name="x">示例</tool_call>\n~~~',live);
      thenReal('首段\n~~~\n<tool_result>x</tool_result>\n~~~\n',live);
    }
  },
  () => {
    for (const n of [0,1,2,3]) for (const ch of ['~','\x60']) {
      const s=' '.repeat(n);
      thenReal('中\r\n'+s+ch.repeat(4)+'text\r\n'+ch.repeat(3)+'\r\n<think>x</think>\r\n'+ch.repeat(4)+'fake\r\n<tool>y</tool>\r\n'+s+ch.repeat(6)+' \t\r\n');
    }
  },
  () => {
    for (const [open,other] of [['~~~','\x60\x60\x60'],['\x60\x60\x60','~~~']]) {
      thenReal(open+'md\n'+other+'\n<tool>x</tool>\n'+open+'\n');
      safe(open+'md\n'+other+'\n<reasoning>inside</reasoning>',true);
    }
  },
  () => {
    for (const end of ['<thi','</obser','<tool_','<']) for (const mark of ['~~~xml','\x60\x60\x60xml']) {
      const source=mark+'\n<tool>pending</tool>'+end;
      safe(source,true);safe(source,false);
    }
    eq(parse('输出<thi',true),[md('输出')]);
    safe('输出<thi');
  },
  () => {
    for (const s of ['文字~~~不是围栏\n','~~delete~~\n','a~b\n','~~~js\nok\n~~~\n普通文本\n']) thenReal(s);
    thenReal('内联 \x60<think>x</think>\x60 和 \x60\x60<tool>y</tool>\x60\x60\n');
    safe('\x60\x60\x60ts\nconst s = "\x60\x60\x60";\n<think>x</think>\n\x60\x60\x60');
  },
  () => {
    const prefix='~~~\n<think>原文</think>\n~~~\n';
    const a=parse(prefix+'<reasoning><tool_call name="inspect" ignored="a">x</tool_call></reasoning><observation status="ok">y</observation>',false);
    eq(a,[md(prefix),{type:'reasoning',tag:'reasoning',complete:true,metadata:{},children:[
      {type:'tool_call',tag:'tool_call',complete:true,metadata:{name:'inspect'},children:[md('x')]}]},
      {type:'tool_result',tag:'observation',complete:true,metadata:{status:'ok'},children:[md('y')]}]);
    safe('<unsafe>x</unsafe><tool>未完成</think>');
    assert.equal(parse('<tool>未完成',true)[0]?.complete,false);
  },
  () => {
    for (const mark of ['~~~','\x60\x60\x60']) {
      const body='说明\n'+mark+'xml\n<think>中</think>\n<tool_call>demo</tool_call>\n'+mark+'\n';
      for (let i=1;i<=body.length;i++) safe(body.slice(0,i),true);
      const x=parse('<think>前缀\n'+body+'结论</think>',false);
      eq(x,[{...real,children:[md('前缀\n'+body+'结论')]}]);
    }
  },
  () => {
    const big=('   ~~~~xml\n~~~\n<think>代码</think>\n~~~~end\n<tool>仍在围栏内</tool>\n  ~~~~~\n').repeat(2400);
    thenReal(big,true);
    thenReal(big,false);
    safe('~~~md\n'+'<tool_call>演示</tool_call>'.repeat(5000)+'<obs',true);
  },
];
const results=[];
for (const test of tests) {
  try {test();results.push(1);} catch {results.push(0);}
}
console.log(JSON.stringify(results));
