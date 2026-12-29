'use strict';
/* Lê e escreve o formato atual do Insomnia (YAML, "insomnia.rest/5.0").
   Não toca na tela nem na rede: recebe o documento já lido e os ajudantes de app.js. */
const isInsomnia5=d=>!!d&&typeof d==='object'&&/insomnia(\.rest)?\/5/.test(String(d.type||''));
// O Fulvo aceita letras, números, _ . e - no nome de uma variável.
const plainVar=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().replace(/[^\w.-]+/g,'_');

function fromInsomnia5(doc,{uid,newReq,pairs,bodyFrom}){
  const kind=String(doc.type).split('.')[0],obj=x=>x&&typeof x==='object'&&!Array.isArray(x)?x:{},list=x=>Array.isArray(x)?x:[];
  if(!['collection','spec','environment'].includes(kind))throw new Error('Esse arquivo do Insomnia não tem requisições (é um servidor de mock ou MCP).');
  const has=a=>!!a&&!!a.type;
  const items=[],skipped={outros:0,auth:0,scripts:0};let tags=0;
  // {{ _.nome }} e {{ _['nome'] }} viram {{nome}}. Funções {% ... %} não existem no Fulvo e ficam como estão.
  // {% response 'body', 'req_x', '$.token' %}: pega um valor da resposta de outra requisição.
  // No Fulvo, quem guarda o valor é a requisição de origem, em uma variável.
  const TAG=/\{%-?\s*response\s+['"]body['"]\s*,\s*['"]([^'"]+)['"]\s*,\s*(?:'([^']*)'|"([^"]*)")[^%]*%\}/g,newId=new Map(),saves=new Map();
  const tagPath=f=>{
    const m=/^b64::(.*)::46b$/.exec(f);if(m)try{f=new TextDecoder().decode(Uint8Array.from(atob(m[1]),c=>c.charCodeAt(0)))}catch{return null}
    if(!/^\$(\.[\w-]+|\[\d+\]|\['[^']+'\]|\["[^"]+"\])+$/.test(f))return null;
    return[...f.matchAll(/\.([\w-]+)|\[(\d+)\]|\['([^']+)'\]|\["([^"]+)"\]/g)].map(m=>m[2]!=null?Number(m[2]):m[1]??m[3]??m[4]);
  };
  const fromTag=(all,req,f1,f2)=>{
    const path=tagPath(f1??f2),id=newId.get(req);if(!path||!id)return all;
    const key=id+JSON.stringify(path);
    if(!saves.has(key)){const base=plainVar(path.filter(k=>typeof k==='string').at(-1)||'valor'),used=new Set([...saves.values()].map(x=>x.name));let n=base,i=2;while(used.has(n))n=base+'_'+i++;saves.set(key,{req:id,name:n,path})}
    return`{{${saves.get(key).name}}}`;
  };
  (function index(l){for(const x of list(l)){if(x?.meta?.id&&x.method)newId.set(x.meta.id,uid());index(x?.children)}})(doc.collection);
  // Token de pasta tirado de um login: é o token automático do Fulvo.
  const folderToken=a=>{
    if(!has(a)||a.type!=='bearer'||a.disabled)return null;
    const m=new RegExp('^\\s*'+TAG.source+'\\s*$').exec(String(a.token||'')),path=m&&tagPath(m[2]??m[3]),req=m&&newId.get(m[1]);
    return path&&req?{req,path,prefix:a.prefix||''}:null;
  };
  const t=s=>{
    s=(s==null?'':String(s)).replace(TAG,fromTag);tags+=(s.match(/\{%/g)||[]).length;
    return s.replace(/\{\{\s*_((?:\.[\w-]+|\[\s*(?:'[^']*'|"[^"]*")\s*\])+)\s*\}\}/g,(all,p)=>`{{${plainVar([...p.matchAll(/\.([\w-]+)|\[\s*(?:'([^']*)'|"([^"]*)")\s*\]/g)].map(m=>m[1]??m[2]??m[3]).join('.'))}}}`);
  };
  const tidy=l=>pairs(l).map(p=>({...p,k:t(p.k),v:t(p.v)}));
  // Sem tipo, o Insomnia herda da pasta mais próxima. Aqui o valor herdado é copiado para a requisição.
  const auth=a=>{
    if(!has(a))return{type:'inherit'};
    if(a.disabled||a.type==='none')return{type:'none'};
    if(a.type==='bearer')return{type:'bearer',token:t(a.token),prefix:t(a.prefix)};
    if(a.type==='basic')return{type:'basic',user:t(a.username),pass:t(a.password)};
    if(a.type==='apikey')return a.addTo==='cookie'?(skipped.auth++,{type:'inherit'}):{type:'apikey',key:t(a.key),value:t(a.value),in:a.addTo==='queryParams'?'query':'header'};
    skipped.auth++;return{type:'inherit'};
  };
  const flatten=(o,p='')=>Object.entries(obj(o)).flatMap(([k,v])=>v&&typeof v==='object'&&!Array.isArray(v)?flatten(v,p+k+'.'):[[plainVar(p+k),t(typeof v==='string'?v:JSON.stringify(v))]]);
  const folderVars=new Map();
  // Do primeiro para o último pela ordem salva; sem ela, vale a ordem do arquivo.
  const sorted=l=>list(l).map((x,i)=>[x,i]).sort(([a,i],[b,j])=>((a?.meta?.sortKey??0)-(b?.meta?.sortKey??0))||i-j).map(([x])=>x);
  const scripts=x=>{if(x.scripts?.preRequest||x.scripts?.afterResponse)skipped.scripts++};
  function walk(children,parent,up){
    for(const x of sorted(children)){
      if(!x||typeof x!=='object')continue;
      const id=newId.get(x.meta?.id)||uid();
      if(!('url' in x)&&!('method' in x)&&!('reflectionApi' in x)){
        scripts(x);items.push({id,type:'dir',parent,name:String(x.name||'Pasta'),open:false,token:folderToken(x.authentication)});const tk=items.at(-1).token;
        for(const[k,v]of flatten(x.environment))if(!folderVars.has(k))folderVars.set(k,v);
        walk(x.children,id,{auth:tk?null:has(x.authentication)?x.authentication:up.auth,headers:[...up.headers,...list(x.headers)]});continue;
      }
      if(!x.method){skipped.outros++;continue}
      scripts(x);
      const own=tidy(x.headers).filter(p=>!/^insomnia\//.test(p.v)),names=new Set(own.filter(p=>p.on).map(p=>p.k.toLowerCase()));
      const inherited=new Map(tidy(up.headers).filter(p=>p.on&&!names.has(p.k.toLowerCase())).map(p=>[p.k.toLowerCase(),p]));
      let url=t(x.url);
      for(const p of list(x.pathParameters))if(p?.name)url=url.replace(new RegExp('/:'+String(p.name).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=[/?#]|$)','g'),()=>'/'+(p.value?t(p.value):`{{${plainVar(p.name)}}}`));
      const b=obj(x.body),body=bodyFrom(b.mimeType,b.text,b.params);
      body.text=t(body.text);body.vars=t(body.vars);for(const p of body.form){p.k=t(p.k);p.v=t(p.v)}
      const m=String(x.method).toUpperCase();
      items.push(newReq({id,parent,name:String(x.name||x.url||'Requisição'),method:['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'].includes(m)?m:'GET',url,
        params:tidy(x.parameters),headers:[...inherited.values(),...own],auth:auth(has(x.authentication)?x.authentication:up.auth),body}));
    }
  }
  if(kind!=='environment'){
    const root=uid();items.push({id:root,type:'dir',parent:null,name:String(doc.name||'Insomnia'),open:true,token:folderToken(doc.authentication)});scripts(doc);
    walk(doc.collection,root,{auth:items[0].token?null:doc.authentication,headers:list(doc.headers)});
  }
  const envs=[],base=doc.environments,env=(name,...data)=>{
    const vars=new Map([...folderVars,...data.flatMap(d=>flatten(d))]);
    if(vars.size)envs.push({id:uid(),name:String(name||'Ambiente'),vars:[...vars].map(([k,v])=>({id:uid(),k,v,on:true}))});
  };
  const subs=sorted(base?.subEnvironments);
  if(!subs.length)env(!base?.name||base.name==='Base Environment'?doc.name:base.name,base?.data);
  for(const s of subs)env(s?.name,base?.data,s?.data);
  if(kind==='environment'&&!envs.length)throw new Error('Esse ambiente do Insomnia está vazio.');
  for(const x of saves.values())(items.find(i=>i.id===x.req).save??=[]).push({id:uid(),name:x.name,from:'body',path:x.path});
  const n=[];
  if(skipped.outros)n.push(`${skipped.outros} de gRPC, WebSocket ou Socket.IO`);
  if(skipped.auth)n.push(`${skipped.auth} com autenticação que o Fulvo não tem`);
  if(skipped.scripts)n.push(`${skipped.scripts} com scripts`);
  if(tags)n.push(`${tags} campo${tags>1?'s':''} com função {% %}`);
  return{items,envs,notes:n};
}

/* ---- exportar ---- */
const SECRET=/(token|senha|pass(word|wd)?|pwd|secret|segredo|api[-_.]?key|chave|auth(?!or(?!iz))|credential|cookie|jwt|bearer)/i;
// `keep` leva tokens e senhas; sem ele, só passam os que já são uma {{variável}}.
function toInsomnia5(items,envs,{name='Fulvo',keep=false,rootToken=null,hex}){
  const ids=new Map(),idOf=(p,k)=>{if(!ids.has(k))ids.set(k,p+'_'+hex());return ids.get(k)};
  let hidden=0;
  const ref=k=>'{{ _'+k.split('.').map(p=>/^[A-Za-z_]\w*$/.test(p)?'.'+p:`['${p}']`).join('')+' }}';
  const t=s=>String(s??'').replace(/\{\{\s*(?:_\.)?([\w.-]+)\s*\}\}/g,(all,k)=>ref(k));
  const only=s=>/^\s*(\w+\s+)?\{\{[^{}]+\}\}\s*$/.test(String(s??''));
  const secret=s=>{if(keep||!s||only(s))return t(s);hidden++;return''};
  const pair=(p,x={})=>({name:t(p.k),value:SECRET.test(p.k)?secret(p.v):t(p.v),disabled:!p.on,...x});
  // O login do Fulvo vira a função de resposta do Insomnia, que faz o mesmo papel.
  const jsonPath=p=>'$'+p.map(k=>/^[A-Za-z_]\w*$/.test(k)?'.'+k:typeof k==='number'?`[${k}]`:`['${k}']`).join('');
  const present=new Set(items.map(i=>i.id));
  const tokenAuth=x=>x&&present.has(x.req)?{type:'bearer',token:`{% response 'body', '${idOf('req',x.req)}', 'b64::${btoa(String.fromCharCode(...new TextEncoder().encode(jsonPath(x.path))))}::46b', 'when-expired', 600 %}`,prefix:x.prefix||'',disabled:false}:null;
  const logins=new Set([rootToken,...items.map(i=>i.token)].filter(Boolean).map(x=>x.req));
  const auth=r=>{const a=r.auth;
    if(a.type==='inherit')return logins.has(r.id)?{type:'none'}:{};
    if(a.type==='bearer')return{type:'bearer',token:secret(a.token),prefix:t(a.prefix),disabled:false};
    if(a.type==='basic')return{type:'basic',useISO88591:false,username:t(a.user),password:secret(a.pass),disabled:false};
    if(a.type==='apikey')return{type:'apikey',key:t(a.key),value:secret(a.value),addTo:a.in==='query'?'queryParams':'header',disabled:false};
    return{type:'none'};
  };
  const body=b=>{
    if(b.type==='json')return{mimeType:'application/json',text:t(b.text)};
    if(b.type==='xml')return{mimeType:'application/xml',text:t(b.text)};
    if(b.type==='text')return{mimeType:'text/plain',text:t(b.text)};
    if(b.type==='graphql'){let v;try{v=b.vars?.trim()?JSON.parse(b.vars):undefined}catch{v=b.vars}return{mimeType:'application/graphql',text:t(JSON.stringify({query:b.text,variables:v}))}}
    if(b.type==='urlencoded')return{mimeType:'application/x-www-form-urlencoded',params:b.form.map(p=>pair(p))};
    if(b.type==='multipart')return{mimeType:'multipart/form-data',params:b.form.map(p=>p.file?{name:t(p.k),value:'',type:'file',fileName:'',disabled:!p.on}:pair(p))};
    return{};
  };
  // Valores guardados de respostas viram um script equivalente.
  const script=r=>(r.save||[]).map(x=>`insomnia.environment.set(${JSON.stringify(x.name)}, ${x.from==='header'?`insomnia.response.headers.find(h => h.key.toLowerCase() === ${JSON.stringify(x.path[0].toLowerCase())})?.value`:'insomnia.response.json()'+x.path.map(k=>`?.[${JSON.stringify(k)}]`).join('')});`).join('\n');
  const walk=parent=>items.filter(i=>(present.has(i.parent)?i.parent:null)===parent).map((i,n)=>{
    if(i.type==='dir')return{name:i.name,meta:{id:idOf('fld',i.id),sortKey:n},...(tokenAuth(i.token)?{authentication:tokenAuth(i.token)}:{}),children:walk(i.id)};
    const after=script(i);
    return{url:t(i.url),name:i.name,meta:{id:idOf('req',i.id),sortKey:n},method:i.method,body:body(i.body),parameters:i.params.filter(p=>p.k).map(p=>pair(p)),headers:i.headers.filter(p=>p.k).map(p=>pair(p)),authentication:auth(i),
      ...(after?{scripts:{afterResponse:after}}:{})};
  });
  const data=e=>{
    const o={};
    for(const v of e.vars){if(!v.on||!v.k)continue;
      const val=SECRET.test(v.k)?secret(v.v):t(v.v),ks=v.k.split('.').filter(Boolean);let q=o;
      for(const k of ks.slice(0,-1)){if(!Object.hasOwn(q,k)||typeof q[k]!=='object')Object.defineProperty(q,k,{value:{},enumerable:true,writable:true,configurable:true});q=q[k]}
      if(ks.length)Object.defineProperty(q,ks.at(-1),{value:val,enumerable:true,writable:true,configurable:true});
    }
    return o;
  };
  const collection=walk(null),root=tokenAuth(rootToken);
  return{doc:{type:'collection.insomnia.rest/5.0',schema_version:'5.1',name,meta:{id:'wrk_'+hex()},collection,...(root?{authentication:root}:{}),
    environments:{name:'Base Environment',meta:{id:'env_'+hex()},data:{},subEnvironments:envs.map((e,n)=>({name:e.name,meta:{id:'env_'+hex(),sortKey:n},data:data(e)}))}},hidden};
}
if(typeof module!=='undefined')module.exports={fromInsomnia5,toInsomnia5,isInsomnia5};
