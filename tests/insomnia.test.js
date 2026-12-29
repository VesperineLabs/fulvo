const test=require('node:test'),eq=require('node:assert/strict'),y=require('../ui/js-yaml.min.js');
const{fromInsomnia5,toInsomnia5,isInsomnia5}=require('../ui/insomnia.js');
let n=0;const uid=()=>'i'+n++,hex=()=>String(++n).padStart(32,'0');
const newReq=o=>({id:uid(),type:'req',parent:null,name:'',method:'GET',url:'',params:[],headers:[],auth:{type:'inherit'},body:{type:'none',text:'',form:[],vars:''},...o});
const pairs=l=>(l||[]).map(p=>({id:uid(),k:p.name,v:p.value??'',on:!p.disabled,...(p.type==='file'?{file:true}:{})}));
const bodyFrom=(m,text,form)=>({type:/json/.test(m||'')?'json':'none',text:text||'',form:pairs(form),vars:''});
const read=d=>fromInsomnia5(y.load(d,{schema:y.CORE_SCHEMA}),{uid,newReq,pairs,bodyFrom});
test('importa pastas, herança, variáveis e login por resposta',()=>{
  const x=read(`
type: collection.insomnia.rest/5.0
name: Loja
collection:
  - name: api
    meta: {id: fld_1, sortKey: 2}
    headers: [{name: X-App, value: loja}]
    authentication: {type: bearer, token: "{% response 'body', 'req_login', 'b64::JC50b2tlbg==::46b', 'always', 60 %}"}
    environment: {versao: v1}
    children:
      - {url: "{{ _.base_url }}/{{ _['versao'] }}/pedidos/:id", name: Ver, method: GET, meta: {id: req_a}, pathParameters: [{name: id, value: "{% response 'body', 'req_b', '$.pedido.id' %}"}]}
      - {url: "{{ _.base_url }}/x", name: Criar, method: POST, meta: {id: req_b}, authentication: {type: basic, username: u, password: p}, body: {mimeType: application/json, text: '{"a":"{{ _.api.k }}"}'}, scripts: {afterResponse: x()}}
  - {url: "{{ _.base_url }}/login", name: Login, method: POST, meta: {id: req_login, sortKey: 1}}
  - {url: "grpc://x", name: g, reflectionApi: {enabled: false}, meta: {id: greq_1, sortKey: 3}}
environments:
  name: Base Environment
  data: {base_url: "http://a", api: {k: 1}}
  subEnvironments: [{name: Prod, data: {base_url: "http://p"}}]`);
  const by=k=>x.items.find(i=>i.name===k);
  eq.deepEqual(x.items.map(i=>i.name),['Loja','Login','api','Ver','Criar']);
  eq.equal(by('Ver').url,'{{base_url}}/{{versao}}/pedidos/{{id}}');eq.equal(by('Ver').auth.type,'inherit');eq.equal(by('Ver').headers[0].k,'X-App');
  eq.deepEqual(by('api').token,{req:by('Login').id,path:['token'],prefix:''});
  eq.deepEqual(by('Criar').save.map(s=>[s.name,s.path]),[['id',['pedido','id']]]);
  eq.equal(by('Criar').auth.pass,'p');eq.equal(by('Criar').body.text,'{"a":"{{api.k}}"}');
  eq.deepEqual(x.envs.map(e=>[e.name,Object.fromEntries(e.vars.map(v=>[v.k,v.v]))]),[['Prod',{versao:'v1',base_url:'http://p','api.k':'1'}]]);
  eq.equal(x.notes.length,2);
});
test('exporta e lê de volta; segredos saem em branco',()=>{
  const on=true,items=[{id:'d',type:'dir',parent:null,name:'api',token:{req:'l',path:['data','token'],prefix:''}},
    newReq({id:'l',parent:'d',name:'Login',method:'POST',url:'{{base_url}}/login',body:{type:'json',text:'{"u":"{{usuario}}"}',form:[],vars:''}}),
    newReq({id:'g',parent:'d',name:'Ver',url:'{{base_url}}/p/{{pedido-id}}',headers:[{k:'X-Api-Key',v:'abc',on},{k:'X-Tok',v:'1',on:false}],save:[{name:'pid',from:'body',path:['itens',0,'id']}]}),
    newReq({id:'b',parent:'d',name:'B',auth:{type:'bearer',token:'segredo123'}}),newReq({id:'v',parent:'d',name:'V',auth:{type:'bearer',token:'{{tk}}'}})];
  const envs=[{id:'e',name:'Local',vars:[{k:'base_url',v:'http://a',on},{k:'api_key',v:'zzz',on},{k:'a.b',v:'1',on}]}];
  const out=k=>{const o=toInsomnia5(items,envs,{name:'x',keep:k,hex});return{...o,text:y.dump(o.doc,{lineWidth:-1,noRefs:true})}};
  const a=out(false);eq.equal(a.hidden,3);for(const s of['abc','segredo123','zzz'])eq.ok(!a.text.includes(s));
  for(const s of['abc','segredo123','zzz'])eq.ok(out(true).text.includes(s));
  const f=a.doc.collection[0];eq.match(f.authentication.token,/'b64::JC5kYXRhLnRva2Vu::46b'/);eq.equal(f.children[0].authentication.type,'none');
  eq.equal(f.children[1].url,"{{ _.base_url }}/p/{{ _['pedido-id'] }}");eq.equal(f.children[3].authentication.token,'{{ _.tk }}');
  eq.equal(f.children[1].scripts.afterResponse,'insomnia.environment.set("pid", insomnia.response.json()?.["itens"]?.[0]?.["id"]);');
  const d=y.load(a.text,{schema:y.CORE_SCHEMA});eq.ok(isInsomnia5(d));const x=read(a.text),api=x.items.find(i=>i.name==='api');
  eq.deepEqual(api.token.path,['data','token']);eq.equal(api.token.req,x.items.find(i=>i.name==='Login').id);
  eq.equal(x.items.find(i=>i.name==='Ver').url,'{{base_url}}/p/{{pedido-id}}');
  eq.deepEqual(x.envs[0].vars.map(v=>v.k),['base_url','api_key','a.b']);
});
