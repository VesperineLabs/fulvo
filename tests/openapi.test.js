// Rodar com: npm test
const test=require('node:test'),eq=require('node:assert/strict');
const{fromOpenApi,isOpenApi,specCandidates}=require('../ui/openapi.js');
let n=0;const uid=()=>'i'+n++;
const newReq=o=>({id:uid(),type:'req',parent:null,name:'',method:'GET',url:'',params:[],headers:[],auth:{type:'inherit'},body:{type:'none',text:'',form:[],vars:''},...o});
const run=(d,src)=>{const x=fromOpenApi(d,{uid,newReq},src);return{...x,req:x.items.filter(i=>i.type==='req')}};
const kv=l=>Object.fromEntries(l.map(p=>[p.k,p.v]));

test('OpenAPI 3: url, parâmetros, corpo, pastas e auth',()=>{
  const x=run({openapi:'3.0.3',info:{title:'Loja'},servers:[{url:'https://{amb}.x.com/v1/',variables:{amb:{default:'dev'}},description:'Dev'},{url:'/api',description:'Local'}],
    security:[{jwt:[]}],components:{securitySchemes:{jwt:{type:'http',scheme:'bearer'},chave:{type:'apiKey',in:'header',name:'X-Key'}},
      schemas:{No:{type:'object',properties:{id:{type:'integer',readOnly:true},nome:{type:'string',example:'Ana'},filho:{$ref:'#/components/schemas/No'},quando:{type:'string',format:'date'}}}}},
    paths:{'/pedidos/{id}/itens/{itemId}':{parameters:[{name:'id',in:'path',required:true,example:7},{name:'itemId',in:'path',required:true}],
        get:{tags:['pedidos'],summary:'Ver item',parameters:[{name:'pagina',in:'query',schema:{type:'integer',default:1}},{name:'q',in:'query',required:true,schema:{type:'string'}}]}},
      '/login':{post:{security:[],requestBody:{content:{'application/json':{schema:{$ref:'#/components/schemas/No'}}}}}},
      '/k':{get:{security:[{chave:[]}]}}}},'http://localhost:3000/docs-json');
  const[item,login,k]=x.req;
  eq.equal(item.url,'{{base_url}}/pedidos/{{pedidos_id}}/itens/{{itemId}}');
  eq.deepEqual(item.params.map(p=>[p.k,p.v,p.on]),[['pagina','1',false],['q','',true]]);
  eq.equal(x.items.find(i=>i.id===item.parent).name,'pedidos');
  eq.equal(item.auth.type,'inherit');eq.equal(login.auth.type,'none');
  eq.deepEqual(k.auth,{type:'apikey',key:'X-Key',value:'{{chave}}',in:'header'});
  eq.deepEqual(JSON.parse(login.body.text),{nome:'Ana',quando:'2026-01-01'});
  eq.deepEqual(x.envs.map(e=>[e.name,kv(e.vars)]),[['Loja - Dev',{base_url:'https://dev.x.com/v1',chave:'',itemId:'',pedidos_id:'7'}],['Loja - Local',{base_url:'http://localhost:3000/api',chave:'',itemId:'',pedidos_id:'7'}]]);
  eq.deepEqual(x.blank,['chave']);
});
test('Swagger 2: formulário, arquivo e endereço',()=>{
  const x=run({swagger:'2.0',info:{title:'V'},host:'x.com',basePath:'/v2',schemes:['https'],paths:{
    '/a':{post:{consumes:['multipart/form-data'],parameters:[{name:'foto',in:'formData',type:'file'},{name:'nome',in:'formData',type:'string',default:'z'}]}},
    '/b':{put:{parameters:[{in:'body',name:'b',schema:{type:'array',items:{type:'string',enum:['x']}}}]}}}});
  eq.equal(x.req[0].body.type,'multipart');eq.equal(x.req[0].body.form[0].file,true);eq.equal(x.req[0].body.form[1].v,'z');
  eq.deepEqual(JSON.parse(x.req[1].body.text),['x']);eq.equal(kv(x.envs[0].vars).base_url,'https://x.com/v2');
});
test('sem servidor nem link, avisa; sem rota, erro',()=>{
  eq.equal(run({openapi:'3.1.0',paths:{'/a':{get:{}}}}).guessed,true);
  eq.throws(()=>run({openapi:'3.1.0',webhooks:{}}),/nenhuma rota/);
  eq.equal(isOpenApi({info:{},item:[]}),false);
});
test('procura o documento a partir da página, só na mesma origem',()=>{
  const c=specCandidates('http://localhost:8000/docs/',"SwaggerUIBundle({ url: '/openapi.json' }) url:'https://outro.com/x'");
  eq.equal(c[0],'http://localhost:8000/openapi.json');eq.ok(c.includes('http://localhost:8000/docs-json'));eq.ok(c.every(u=>u.startsWith('http://localhost:8000')));
});
