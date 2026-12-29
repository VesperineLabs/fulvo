const test=require('node:test'),eq=require('node:assert/strict');
const{evaluate,parsePath}=require('../ui/checks.js');
const ok=(c,out,json,sub)=>evaluate(c,{status:200,total:50,...out},json,sub).map(x=>x.ok);
test('status',()=>{
  eq.deepEqual(ok([],{status:204}),[true]);eq.deepEqual(ok([],{status:404}),[false]);
  const s=v=>[{kind:'status',value:v}];
  eq.deepEqual(ok(s('404'),{status:404}),[true]);eq.deepEqual(ok(s('200, 201'),{status:201}),[true]);
  eq.deepEqual(ok(s('4XX'),{status:422}),[true]);eq.deepEqual(ok(s('abc')),[false]);eq.deepEqual(ok(s('')),[false]);
});
test('campos',()=>{
  const j={a:null,itens:[{id:7,pago:false,nome:''}]},p=parsePath('itens[0].id');
  eq.deepEqual(p,['itens','0','id']);
  eq.deepEqual(ok([{kind:'exists',path:['a']},{kind:'exists',path:['b']},{kind:'exists',path:['toString']},{kind:'exists',path:[]}],{},j),[true,false,false,false]);
  eq.deepEqual(ok([{kind:'equals',path:p,value:'{{x}}'},{kind:'equals',path:['itens',0,'pago'],value:'false'},{kind:'equals',path:['itens',0,'nome'],value:''},{kind:'equals',path:['a'],value:'null'},{kind:'equals',path:p,value:'8'}],{},j,v=>v.replace('{{x}}','7')),[true,true,true,true,false]);
  eq.deepEqual(ok([{kind:'exists',path:['a']}],{},undefined),[false]);
});
test('tempo e erro de conexão',()=>{
  eq.deepEqual(ok([{kind:'time',value:'50'},{kind:'time',value:'49'},{kind:'time',value:'x'}]),[true,false,false]);
  eq.deepEqual(evaluate([],{error:'caiu'}),[{ok:false,text:'caiu'}]);
});
