'use strict';
const call=window.__TAURI__.core.invoke;
const $=s=>document.querySelector(s);
const uid=()=>Math.random().toString(36).slice(2,10)+Date.now().toString(36);
// Cria elementos sempre com texto puro: nada vindo de uma resposta vira HTML.
function h(tag,props={},...kids){
  const e=document.createElement(tag);
  for(const[k,v]of Object.entries(props)){
    if(v==null||v===false)continue;
    if(k.startsWith('on'))e.addEventListener(k.slice(2),v);
    else if(k==='class')e.className=v;
    else if(k==='value'||k==='checked')e[k]=v;
    else e.setAttribute(k,v===true?'':v);
  }
  e.append(...kids.flat().filter(x=>x!=null&&x!==false));
  return e;
}
let toastT;
function toast(m){const t=$('#toast');t.textContent=m;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>t.hidden=true,3800)}
const copy=async s=>{try{await call('copy_text',{text:s});toast('Copiado')}catch(e){toast('Não consegui copiar: '+e)}};
async function download(name,data){
  const bytes=typeof data==='string'?new TextEncoder().encode(data):data;
  try{return await call('save_file',{name,b64:b64(bytes)})}catch(e){toast('Não consegui salvar o arquivo: '+e);return false}
}

/* ---------- estado ---------- */
const METHODS=['GET','POST','PUT','PATCH','DELETE','HEAD','OPTIONS'];
const newReq=(o={})=>({id:uid(),type:'req',parent:null,name:'Nova requisição',method:'GET',url:'',params:[],headers:[],auth:{type:'inherit'},body:{type:'none',text:'',form:[],vars:''},...o});
const SAMPLE='http://localhost:4870/echo';
function sample(){
  const f=uid();
  return[{id:f,type:'dir',parent:null,name:'Exemplo de token',open:true},
    newReq({parent:f,name:'1. Fazer login',method:'POST',url:SAMPLE+'/login',body:{type:'json',text:'{\n  "usuario": "teste",\n  "senha": "123"\n}',form:[],vars:''}}),
    newReq({parent:f,name:'2. Rota protegida',url:SAMPLE+'/privado'})];
}
let S,dataFile='',sealed=false,ui={side:'tree',tab:'params',rtab:'body',view:'pretty'};
const responses=new Map(),files=new Map(),running=new Map();
function seed(){
  const f=uid(),a=newReq({parent:f,name:'Testar GET',url:'{{base_url}}/echo',params:[{k:'ola',v:'mundo',on:true}]});
  const b=newReq({parent:f,name:'Testar POST com JSON',method:'POST',url:'{{base_url}}/echo',body:{type:'json',text:'{\n  "nome": "Fulvo",\n  "login": false\n}',form:[],vars:''}});
  const e=uid();
  return{v:2,token:null,items:[{id:f,type:'dir',parent:null,name:'Comece aqui',open:true},a,b,...sample()],envs:[{id:e,name:'Local',vars:[{k:'base_url',v:'http://localhost:4870',on:true}]}],env:e,active:a.id,history:[],opt:{timeout:30,follow:true,tls:true}};
}
// v1 não tinha token de pasta: "sem autenticação" era só o padrão, e "herdar" se comporta igual até existir um token.
function upgrade(d){
  if(d.v>=2)return false;
  for(const i of d.items)if(i.type==='req'&&i.auth.type==='none')i.auth={type:'inherit'};
  d.items.push(...sample());d.token=null;d.v=2;return true;
}
let saveT,dirty=false;
function save(){dirty=true;clearTimeout(saveT);saveT=setTimeout(flush,350)}
async function flush(){
  clearTimeout(saveT);if(!dirty)return;dirty=false;
  try{await call('save_data',{text:JSON.stringify(S)})}
  catch(e){dirty=true;toast('Não consegui salvar: '+e)}
}
// As respostas do histórico ficam em outro arquivo, protegido igual, para não regravar tudo a cada tecla.
const past=new Map(),KEEP_ONE=512*1024,KEEP_ALL=8*1024*1024;let pastT,pastDirty=false;
function savePast(){pastDirty=true;clearTimeout(pastT);pastT=setTimeout(flushPast,1500)}
async function flushPast(){
  clearTimeout(pastT);if(!pastDirty)return;pastDirty=false;
  let sum=0;const out={};
  // Do mais novo para o mais antigo: quando o espaço acaba, some a resposta mais velha.
  for(const x of S.history){const o=past.get(x.id);if(!o)continue;sum+=(o.body||'').length+2000;if(sum>KEEP_ALL)past.delete(x.id);else out[x.id]=o}
  for(const id of past.keys())if(!out[id])past.delete(id);
  try{await call('save_history',{text:JSON.stringify(out)})}catch(e){toast('Não consegui salvar o histórico: '+e)}
}
function keepPast(id,out){
  if(S.opt.keepRes===false)return;
  const{bytes,text,saved,lost,...o}=out;
  if(bytes){if(bytes.length>KEEP_ONE)o.big=true;else o.body=b64(bytes)}
  past.set(id,o);savePast();
}
function recall(id){
  const o=past.get(id);if(!o)return null;
  if(o.error)return o;
  const bytes=o.big?new Uint8Array():unb64(o.body||'');return{...o,bytes,text:new TextDecoder().decode(bytes)};
}
// Grava o que estiver pendente antes de fechar; se falhar, avisa uma vez e deixa fechar na segunda.
let closeWarned=false;
window.__TAURI__.window.getCurrentWindow().onCloseRequested(async e=>{
  await flush();await flushPast();
  if(dirty&&!closeWarned){closeWarned=true;e.preventDefault()}
});
const cur=()=>S.items.find(i=>i.id===S.active&&i.type==='req');

/* ---------- variáveis ---------- */
const VAR=/\{\{\s*(?:_\.)?([\w.-]+)\s*\}\}/g;
function envMap(env){const e=S.envs.find(e=>e.id===env);return new Map((e?.vars||[]).filter(v=>v.on&&v.k&&!(v.need&&v.v==='')).map(v=>[v.k,v.v]))}
function sub(s,miss,env=S.env){
  const m=envMap(env);let out=String(s??'');
  for(let i=0;i<5;i++){const n=out.replace(VAR,(all,k)=>m.has(k)?m.get(k):all);if(n===out)break;out=n}
  if(miss)for(const x of out.matchAll(VAR))miss.add(x[1]);
  return out;
}

/* ---------- monta a requisição final ---------- */
function build(r,{env=S.env,token=null}={}){
  const miss=new Set(),v=s=>sub(s,miss,env);
  let url=v(r.url).trim();
  if(url&&!/^[a-z][a-z\d+.-]*:\/\//i.test(url))url='http://'+url;
  const q=r.params.filter(p=>p.on&&p.k).map(p=>[v(p.k),v(p.v)]);
  const headers=r.headers.filter(p=>p.on&&p.k).map(p=>[v(p.k).trim(),v(p.v)]);
  const a=r.auth;
  if(token){const x=scopeFor(r);if(x)headers.push(['Authorization',/^bearer\s/i.test(token)?token:(v(x.token.prefix)||'Bearer')+' '+token])}
  if(a.type==='bearer')headers.push(['Authorization',(v(a.prefix)||'Bearer')+' '+v(a.token)]);
  if(a.type==='basic')headers.push(['Authorization','Basic '+b64(new TextEncoder().encode(v(a.user)+':'+v(a.pass)))]);
  if(a.type==='apikey'&&a.key)(a.in==='query'?q:headers).push([v(a.key),v(a.value)]);
  if(q.length){
    const[base,hash]=url.split(/#(.*)/s);
    url=base+(base.includes('?')?(/[?&]$/.test(base)?'':'&'):'?')+q.map(([k,x])=>encodeURIComponent(k)+'='+encodeURIComponent(x)).join('&')+(hash?'#'+hash:'');
  }
  const b=r.body;let body=null;
  if(b.type==='json')body={kind:'text',text:v(b.text),type:'application/json'};
  if(b.type==='text')body={kind:'text',text:v(b.text),type:'text/plain; charset=utf-8'};
  if(b.type==='xml')body={kind:'text',text:v(b.text),type:'application/xml'};
  if(b.type==='graphql'){
    let vars;const raw=v(b.vars).trim();
    if(raw)try{vars=JSON.parse(raw)}catch{throw new Error('As variáveis do GraphQL não são um JSON válido')}
    body={kind:'text',text:JSON.stringify({query:v(b.text),variables:vars}),type:'application/json'};
  }
  const form=b.form.filter(p=>p.on&&p.k);
  if(b.type==='urlencoded')body={kind:'text',text:new URLSearchParams(form.map(p=>[v(p.k),v(p.v)])).toString(),type:'application/x-www-form-urlencoded'};
  if(b.type==='multipart')body={kind:'multipart',parts:form.map(p=>{
    if(!p.file)return{name:v(p.k),value:v(p.v)};
    const f=files.get(p.id);if(!f)throw new Error(`Escolha de novo o arquivo do campo "${p.k}"`);
    return{name:v(p.k),filename:f.name,type:f.type,b64:f.b64};
  })};
  return{method:r.method,url,headers,body,miss};
}
function b64(bytes){let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s)}
const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));

/* ---------- token da pasta ----------
   Uma pasta (ou a raiz) guarda { req, path, prefix }: qual requisição faz login e onde o token está na resposta.
   O valor do token fica só na memória, separado por ambiente. */
const tokens=new Map(),logins=new Map();
const ROOT={id:'raiz',get token(){return S.token},set token(v){S.token=v},name:'todas as requisições'};
const scopes=()=>[ROOT,...S.items.filter(i=>i.type==='dir')].filter(x=>x.token);
const isLogin=r=>scopes().some(x=>x.token.req===r.id);
const scopeName=x=>x===ROOT?ROOT.name:`"${x.name}"`;
function folders(r){const out=[];for(let p=r.parent;p;){const d=S.items.find(i=>i.id===p);if(!d)break;out.push(d);p=d.parent}return out}
// Qual token vale para esta requisição: o da pasta mais próxima. Login nunca usa token, para não depender de si mesmo.
function scopeFor(r){
  if(r.auth.type!=='inherit'||isLogin(r)||r.headers.some(x=>x.on&&x.k.trim().toLowerCase()==='authorization'))return null;
  return[...folders(r),ROOT].find(x=>x.token)||null;
}
const tkey=(x,env)=>x.id+'|'+(env||'');
function cached(x,env){const t=tokens.get(tkey(x,env));return t&&(!t.exp||t.exp-5000>Date.now())?t:null}
const dig=(o,path)=>path.reduce((a,k)=>a==null?undefined:a[k],o);
const showPath=p=>p.join('.');
function expiry(json,path,val){
  try{const p=JSON.parse(new TextDecoder().decode(unb64(val.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))));if(p.exp>0)return p.exp*1000}catch{}
  const s=Number(dig(json,path.slice(0,-1))?.expires_in);return s>0?Date.now()+s*1000:0;
}
// Toda resposta boa de um login atualiza o token das pastas que dependem dele. Devolve o que deu errado, se houver.
function capture(r,out,env){
  let bad=null;
  for(const x of scopes().filter(x=>x.token.req===r.id)){
    tokens.delete(tkey(x,env));
    if(!(out.status>=200&&out.status<300)){bad=`o login "${r.name}" ${out.error?'falhou: '+out.error:'respondeu '+out.status+'.'}`;continue}
    let j;try{j=JSON.parse(out.text)}catch{}
    const v=dig(j,x.token.path);
    if(typeof v!=='string'||!v){bad=`o login "${r.name}" respondeu, mas sem o campo "${showPath(x.token.path)}". Abra o login e clique no token de novo.`;continue}
    tokens.set(tkey(x,env),{v,exp:expiry(j,x.token.path,v),at:Date.now()});
  }
  return bad;
}
// Requisições simultâneas esperam o mesmo login em vez de disparar vários.
function login(x,env){
  const L=S.items.find(i=>i.id===x.token.req),key=x.token.req+'|'+(env||'');
  if(!L)return Promise.reject(new Error('a requisição de login não existe mais.'));
  if(!logins.has(key))logins.set(key,(async()=>{
    const p=build(L,{env});
    if(p.miss.size)throw new Error(`falta valor no login "${L.name}": ${[...p.miss].join(', ')}.`);
    const out=await transmit(uid(),p);out.env=env;responses.set(L.id,out);
    const bad=capture(L,out,env);remember(L,out,env);if(S.active===L.id)renderRes();
    if(bad)throw new Error(bad);
  })().finally(()=>logins.delete(key)));
  return logins.get(key);
}
function useToken(x,r,path,out){
  x.token={req:r.id,path,prefix:x.token?.prefix||''};
  const bad=capture(r,out,out.env);save();renderTree();renderReq();renderRes();
  toast(bad?'Não deu: '+bad:x===ROOT?'Pronto. Todas as requisições com "Herdar" usam este token':`Pronto. A pasta ${scopeName(x)} usa este token`);
}
function pickScope(r,path,out){
  const list=[...S.items.filter(i=>i.type==='dir').map(d=>[d.id,[...folders(d).reverse(),d].map(f=>f.name).join(' / ')]),['raiz','Todas as requisições']];
  const s=sel(folders(r)[0]?.id||list[0][0],list,()=>{},'Pasta');
  modal('Usar este token em qual pasta?',h('p',{class:'note'},'As requisições dela, e das pastas dentro dela, passam a mandar o token sozinhas.'),s,
    h('div',{class:'line'},h('button',{class:'btn hot',onclick:()=>{closeDlg();useToken(s.value==='raiz'?ROOT:S.items.find(i=>i.id===s.value),r,path,out)}},'Usar token'),h('button',{class:'btn',onclick:closeDlg},'Cancelar')));
}
function tokenMenu(r,path,val,out,x,y){
  const d=folders(r)[0];
  const s=typeof val==='string';
  popup([['Guardar em uma variável...',()=>saveVarDlg(r,'body',path,out)],['Testar se o campo existe',()=>addCheck(r,{kind:'exists',path})],['Testar se é igual a este valor',()=>addCheck(r,{kind:'equals',path,value:s?val:val.raw})],s&&d&&['Usar como token de '+scopeName(d),()=>useToken(d,r,path,out)],s&&[d?'Usar como token de outra pasta...':'Usar como token...',()=>pickScope(r,path,out)],['Copiar valor',()=>copy(s?val:val.raw)]],x,y);
}
// Procura um campo com cara de token para oferecer o atalho.
function findToken(o,path=[]){
  if(!o||typeof o!=='object'||path.length>4)return null;
  const ks=Object.keys(o).slice(0,50);
  for(const n of['accesstoken','token','authtoken','jwt','idtoken','bearertoken'])for(const k of ks)
    if(k.toLowerCase().replace(/[_-]/g,'')===n&&typeof o[k]==='string'&&o[k].length>5)return[...path,k];
  for(const k of ks){const f=findToken(o[k],[...path,k]);if(f)return f}
  return null;
}
function inheritPane(r){
  const p=h('div',{class:'stack'}),x=scopeFor(r);
  if(isLogin(r)){const u=scopes().filter(s=>s.token.req===r.id).map(scopeName).join(', ');return p.append(h('p',{class:'note'},`Este é o login que gera o token de ${u}. Ele mesmo é enviado sem token.`)),p}
  if(!x){p.append(h('p',{class:'note'},r.headers.some(q=>q.on&&q.k.trim().toLowerCase()==='authorization')?'Você já definiu um header Authorization, então ele é usado no lugar do token da pasta.':'Nenhum token definido ainda, então nada é enviado. Rode sua requisição de login e clique no valor do token na resposta.'));return p}
  const L=S.items.find(i=>i.id===x.token.req),t=cached(x,S.env);
  p.append(h('p',{class:'note'},`Usa o token de ${scopeName(x)}, pego no campo `,h('code',{},showPath(x.token.path)),` de "${L?.name||'?'}".`),
    h('p',{class:'note'},t?'Token em mãos'+(t.exp?', vence às '+new Date(t.exp).toLocaleTimeString('pt-BR'):'')+'.':'Sem token válido agora. O login roda sozinho no próximo envio.'),
    field('Prefixo',x.token,'prefix',{ph:'Bearer'}),
    h('div',{class:'line'},h('button',{class:'btn',onclick:async()=>{try{await login(x,S.env);toast('Token renovado')}catch(e){toast('Não renovou: '+e.message)}if(ui.tab==='auth'&&cur())renderPane()}},'Renovar agora'),
      L&&h('button',{class:'btn',onclick:()=>open(L.id)},'Abrir login'),
      h('button',{class:'btn grow',onclick:()=>{x.token=null;save();renderTree();renderReq();renderRes()}},'Parar de usar')));
  return p;
}

/* ---------- valores guardados em variáveis ----------
   r.save lista { id, name, from, path }: a cada resposta 2xx, o valor vai para a variável do ambiente usado no envio. */
// Inteiros grandes demais para o JavaScript ficam como texto, para um id não ser arredondado.
const exactJson=t=>JSON.parse(t,(k,v,c)=>typeof v==='number'&&!Number.isSafeInteger(v)&&/^-?\d+$/.test(c?.source||'')?c.source:v);
function pluck(rule,out,json){
  if(rule.from==='header')return out.headers.find(([k])=>k.toLowerCase()===rule.path[0].toLowerCase())?.[1];
  const v=dig(json,rule.path);return v==null||typeof v==='object'?undefined:String(v);
}
function setVar(e,name,v){const x=e.vars.find(q=>q.k===name);if(x){x.v=v;x.on=true}else e.vars.push({id:uid(),k:name,v,on:true})}
function remember(r,out,env){
  const rules=r.save||[];delete out.saved;delete out.lost;
  if(!rules.length||!(out.status>=200&&out.status<300))return;
  const e=S.envs.find(x=>x.id===env);
  if(!e){out.lost='Escolha um ambiente para guardar as variáveis desta requisição.';return}
  let j;try{j=exactJson(out.text)}catch{}
  const ok=[],no=[];
  for(const x of rules){const v=pluck(x,out,j);if(v===undefined)no.push(x);else{setVar(e,x.name,v);ok.push(x.name)}}
  if(ok.length)out.saved=`Guardei ${ok.map(n=>`{{${n}}}`).join(', ')} no ambiente "${e.name}".`;
  if(no.length)out.lost=`Não atualizei ${no.map(x=>`{{${x.name}}}, porque a resposta veio sem "${showPath(x.path)}"`).join('; ')}.`;
  save();preview();
}
const cleanName=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().replace(/[^\w.-]+/g,'_');
// Um "id" ganha o nome do que ele identifica. Se alguma rota já espera esse valor (como {{pedidos_id}}), usa o nome dela.
function suggestName(r,path){
  const ks=path.filter(k=>typeof k==='string'),last=ks.at(-1)||'valor',up=ks.at(-2);
  if(!/^_?id$/i.test(last))return cleanName(last);
  const seg=r.url.split(/[?#]/)[0].split('/').filter(x=>x&&!x.includes('{{')&&!x.includes(':')).at(-1)||'';
  const own=up&&!/^(data|result|results|items|content)$/i.test(up)?up:'',one=n=>n.toLowerCase().replace(/e?s$/,'');
  const used=new Set(S.items.filter(i=>i.type==='req').flatMap(i=>[...i.url.matchAll(VAR)].map(m=>m[1])));
  for(const n of[own,seg])if(n)for(const u of used)if(/_id$/i.test(u)&&one(u.slice(0,-3))===one(cleanName(n)))return u;
  return cleanName(own?own+'_id':last);
}
function saveVarDlg(r,from,path,out){
  const inp=h('input',{value:suggestName(r,path),'aria-label':'Nome da variável',spellcheck:'false',autocomplete:'off'}),info=h('p',{class:'note'}),err=h('p',{class:'s5',style:'margin:0',hidden:true});
  const target=()=>S.envs.find(e=>e.id===out.env)||S.envs.find(e=>e.id===S.env);
  const show=()=>{const n=cleanName(inp.value),e=target(),old=e?.vars.some(v=>v.k===n);
    info.textContent=`Use {{${n||'nome'}}} em qualquer campo. A cada resposta com sucesso desta requisição, ela recebe o valor novo`+(e?` no ambiente "${e.name}".`:'. Vou criar um ambiente para ela.')+(old?' Essa variável já existe e o valor dela será trocado.':'')};
  const ok=()=>{
    const name=cleanName(inp.value);if(!name){err.textContent='Dê um nome para a variável.';err.hidden=false;return}
    let e=target();if(!e){e={id:uid(),name:'Local',vars:[]};S.envs.push(e)}
    if(!S.env)S.env=e.id;out.env=e.id;
    r.save=[...(r.save||[]).filter(x=>x.name!==name),{id:uid(),name,from,path}];
    remember(r,out,e.id);save();closeDlg();renderEnv();badge();if(ui.tab==='save')renderPane();renderRes();
  };
  inp.oninput=show;onEnter(inp,ok);
  modal('Guardar em uma variável',h('p',{class:'note'},'Valor de ',h('code',{},showPath(path)),from==='header'?', nos headers.':'.'),inp,info,err,
    h('div',{class:'line'},h('button',{class:'btn hot',onclick:ok},'Guardar'),h('button',{class:'btn',onclick:closeDlg},'Cancelar')));
  show();inp.select();
}
function savePane(r){
  const list=r.save||[],e=S.envs.find(x=>x.id===S.env);
  if(!list.length)return h('p',{class:'note'},'Nada guardado ainda. Envie a requisição e clique em um valor da resposta para usá-lo nas próximas.');
  return h('div',{class:'stack'},h('p',{class:'note'},'Atualizadas a cada resposta com sucesso.'),...list.map(x=>h('div',{class:'saved'},
    h('code',{},`{{${x.name}}}`),h('span',{class:'from'},(x.from==='header'?'header ':'')+showPath(x.path)),h('span',{class:'val'},e?.vars.find(v=>v.on&&v.k===x.name)?.v??'sem valor neste ambiente'),
    h('button',{class:'btn',onclick:()=>copy(`{{${x.name}}}`)},'Copiar'),
    h('button',{class:'x','aria-label':'Parar de guardar '+x.name,title:'Parar de guardar',onclick:()=>{r.save=r.save.filter(q=>q!==x);save();badge();renderPane()}},'✕'))));
}

async function transmit(id,p){
  let out;
  try{out=await call('send_request',{id,payload:{method:p.method,url:p.url,headers:p.headers,body:p.body,follow:S.opt.follow,insecure:!S.opt.tls,timeout:Math.round(S.opt.timeout*1000)}})}
  catch(e){out={error:String(e)}}
  if(out.body!=null){out.bytes=unb64(out.body);delete out.body;out.text=new TextDecoder().decode(out.bytes)}
  return out;
}
async function send(){
  const r=cur();if(!r)return;ui.past=null;
  if(running.has(r.id)){running.get(r.id).abort();return}
  if(!r.url.trim()){toast('Digite uma URL primeiro');$('#url').focus();return}
  const env=S.env;
  try{const p=build(r,{env});if(p.miss.size)return toast('Falta valor para '+[...p.miss].join(', ')+'. Preencha em Ambientes.')}catch(e){return toast(e.message)}
  await execute(r,env);
}
// Envia, renova o token se precisar, guarda variáveis e histórico. Serve ao botão Enviar e à pasta inteira.
async function execute(r,env){
  // Foto da requisição: editar enquanto ela está no ar não muda a repetição depois de renovar o token.
  const shot=structuredClone(r),x=scopeFor(r);
  let id=null,stop;const stopped=new Promise((_,no)=>stop=()=>no(new Error('cancelada')));stopped.catch(()=>{});
  running.set(r.id,{abort:()=>{stop();if(id)call('cancel_request',{id})}});renderSend();
  const go=()=>{id=uid();return transmit(id,build(shot,{env,token:x&&tokens.get(tkey(x,env))?.v}))};
  const renew=()=>Promise.race([login(x,env),stopped]);
  let out,note='';
  try{
    if(x&&!cached(x,env)){const had=tokens.has(tkey(x,env));await renew();note=had?'O token tinha vencido. Refiz o login antes de enviar.':'Fiz o login e peguei o token antes de enviar.'}
    out=await go();
    if(x&&out.status===401&&!note){id=null;await renew();note='O token foi recusado (401). Refiz o login e enviei de novo.';out=await go()}
  }catch(e){out={error:e.message==='cancelada'?'Requisição cancelada.':'Não consegui o token: '+e.message,login:e.message!=='cancelada'&&x?.token?.req}}
  if(!out.error&&note)out.note=note;
  out.env=env;running.delete(r.id);responses.set(r.id,out);
  remember(r,out,env);
  if(isLogin(r)){const bad=capture(r,out,env);if(bad&&out.status<300)toast('Atenção: '+bad)}
  const hid=uid();S.history.unshift({id:hid,at:Date.now(),status:out.status||0,ms:out.total||0,from:r.id,req:{...shot,id:null}});
  S.history.length=Math.min(S.history.length,60);keepPast(hid,out);
  save();renderSend();
  if(S.active===r.id){renderRes();if(['auth','save','tests'].includes(ui.tab))renderPane()}
  if(ui.side==='hist')renderTree();
  return out;
}
function renderSend(){
  document.body.classList.toggle('busy',running.size>0);
  const b=$('#send');if(!b)return;const on=running.has(S.active);
  b.textContent=on?'Cancelar':'Enviar';b.classList.toggle('stop',on);
}

/* ---------- testes ---------- */
function verdict(r,out){
  let j;if(!out.error)try{j=exactJson(out.text)}catch{}
  return evaluate(r.checks,out,j,s=>sub(s,null,out.env));
}
const addCheck=(r,c)=>{(r.checks??=[]).push({id:uid(),...c});save();badge();if(ui.tab==='tests')renderPane();renderRes()};
const KINDS=[['status','Status é'],['exists','Campo existe'],['equals','Campo é igual a'],['time','Tempo máximo (ms)']];
function testsPane(r){
  const out=responses.get(r.id),marks=new Map(),list=r.checks||[],box=h('div',{class:'stack'});
  const mark=()=>{const v=out&&list.length?verdict(r,out):[];for(const[c,e]of marks){const x=v.find(q=>q.id===c.id)||(out?.error?v[0]:null);e.textContent=x?(x.ok?'✓':'✗'):'·';e.className='mk '+(x?(x.ok?'s2':'s5'):'');e.title=x?x.text:'Envie a requisição para testar'}};
  let t;const changed=()=>{save();mark();clearTimeout(t);t=setTimeout(()=>{if(cur()===r)renderRes()},300)};
  box.append(h('p',{class:'note'},list.length?'Conferidos a cada resposta e ao rodar a pasta.':'Sem testes, a requisição passa se responder com status 2xx. Você também pode clicar em um valor da resposta para criar um teste.'));
  for(const c of list){
    const m=h('span',{class:'mk'}),inp=(v,ph,f)=>h('input',{value:v,placeholder:ph,'aria-label':ph,spellcheck:'false',autocomplete:'off',oninput:e=>{f(e.target.value);changed()}});marks.set(c,m);
    box.append(h('div',{class:'check'},m,sel(c.kind,KINDS,v=>{c.kind=v;if(v==='status')c.value='200';if(v==='time')c.value='1000';if(v==='equals')c.value='';save();renderPane();renderRes()},'O que testar'),
      h('div',{class:'args'},c.kind==='exists'||c.kind==='equals'?inp((c.path||[]).join('.'),'campo, como pedido.id',v=>c.path=parsePath(v)):null,c.kind!=='exists'?inp(c.value??'',c.kind==='status'?'200 ou 2xx':c.kind==='time'?'1000':'valor esperado',v=>c.value=v):null),
      h('button',{class:'x','aria-label':'Remover teste',onclick:()=>{r.checks=list.filter(q=>q!==c);save();badge();renderPane();renderRes()}},'✕')));
  }
  box.append(h('div',{class:'line'},h('button',{class:'btn',onclick:()=>addCheck(r,list.some(c=>c.kind==='status')?{kind:'exists',path:[]}:{kind:'status',value:'200'})},'Adicionar teste')));
  mark();return box;
}

/* ---------- rodar uma pasta ----------
   O resultado fica na memória: fechar a janela não para a execução, e reabrir mostra onde ela está. */
const runs=new Map();let runView=null;
const reqsOf=d=>inside(d.id).filter(i=>i.type==='req');
async function runFolder(d){
  const env=S.env,rows=reqsOf(d).filter(r=>!r.skip).map(r=>({r,state:'wait',tests:[]}));
  const run={env,rows,on:true,stop:false,at:performance.now(),ms:0};runs.set(d.id,run);
  const draw=()=>{if(runView===d.id&&$('#dlg').open&&$('#dlg .runs'))runDlg(d)};draw();
  for(const row of rows){
    if(run.stop)break;
    const r=row.r;let out;
    if(!S.items.includes(r)){row.state='gone';continue}
    row.state='run';draw();
    try{
      if(running.has(r.id))throw new Error('Ela já estava sendo enviada.');
      if(!r.url.trim())throw new Error('Está sem URL.');
      const p=build(r,{env});if(p.miss.size)throw new Error('Falta valor para '+[...p.miss].join(', ')+'.');
      run.cur=r.id;out=await execute(r,env);
      row.tests=verdict(r,out);row.status=out.status;row.ms=out.total;
      // Sem a variável nova, as próximas usariam um valor antigo sem ninguém perceber.
      if(out.lost)row.tests.push({ok:false,text:out.lost});
    }catch(e){row.tests=[{ok:false,text:e.message||String(e)}]}
    run.cur=null;row.state=run.stop&&out?.error?'cut':row.tests.every(t=>t.ok)?'ok':'bad';
    if(row.state==='bad'&&S.opt.stopOnFail)run.stop=true;
    draw();
  }
  run.on=false;run.ms=performance.now()-run.at;draw();
}
function runDlg(d){
  runView=d.id;const run=runs.get(d.id),dlg=$('#dlg'),old=dlg.open&&$('.runs')?.scrollTop||0;
  const name=r=>h('span',{class:'nm'},[...folders(r).slice(0,-1).reverse().filter(f=>f!==d&&inside(d.id).includes(f)).map(f=>f.name+' / '),r.name].join(''));
  if(!run){
    const list=reqsOf(d),e=S.envs.find(x=>x.id===S.env);if(!list.length)return toast('Essa pasta não tem requisições');
    const go=h('button',{class:'btn hot',onclick:()=>runFolder(d)}),count=()=>{const n=list.filter(r=>!r.skip).length,del=list.filter(r=>!r.skip&&r.method==='DELETE').length;go.textContent=n===1?'Rodar 1 requisição':`Rodar ${n} requisições`;go.disabled=!n;
      warn.textContent=`Elas são enviadas de verdade, em ordem, ${e?`no ambiente "${e.name}"`:'sem ambiente'}`+(del?`. ${del===1?'Uma delas é':del+' delas são'} DELETE.`:'.')},warn=h('p',{class:'note'});
    count();
    modal(`Rodar "${d.name}"`,warn,h('div',{class:'runs'},list.map(r=>h('label',{class:'run'},h('input',{type:'checkbox',checked:!r.skip,onchange:ev=>{r.skip=!ev.target.checked;save();count()}}),h('span',{class:'m '+r.method},short(r.method)),name(r),h('span',{class:'note'},r.checks?.length?r.checks.length+(r.checks.length===1?' teste':' testes'):'só status 2xx')))),
      h('label',{class:'line'},h('input',{type:'checkbox',checked:!!S.opt.stopOnFail,onchange:ev=>{S.opt.stopOnFail=ev.target.checked;save()}}),'Parar na primeira falha'),
      h('div',{class:'line'},go,h('button',{class:'btn grow',onclick:closeDlg},'Cancelar')));
    return;
  }
  const n=s=>run.rows.filter(x=>x.state===s).length,bad=n('bad'),okN=n('ok'),wait=run.rows.length-bad-okN;
  const sum=run.on?`Rodando: ${okN+bad} de ${run.rows.length}`:[okN&&`${okN} ${okN===1?'passou':'passaram'}`,bad&&`${bad} ${bad===1?'falhou':'falharam'}`,wait&&`${wait} sem resultado`].filter(Boolean).join(', ')+` em ${ms(run.ms)}`;
  const again=()=>{runs.delete(d.id);runDlg(d)};
  modal(`Rodar "${d.name}"`,h('p',{class:'sum '+(run.on?'':bad?'s5':wait?'s4':'s2'),role:'status'},sum),
    h('div',{class:'runs'},run.rows.map(x=>h('div',{class:'run done',tabindex:0,title:'Abrir a requisição',onkeydown:enter,onclick:()=>{if(!S.items.includes(x.r))return toast('Essa requisição foi excluída');closeDlg();ui.tab=x.state==='bad'?'tests':ui.tab;open(x.r.id)}},
      h('span',{class:'mk '+(x.state==='ok'?'s2':x.state==='bad'?'s5':'')},{ok:'✓',bad:'✗',run:'…'}[x.state]||'·'),h('span',{class:'m '+x.r.method},short(x.r.method)),name(x.r),
      h('span',{class:'note'},x.status?`${x.status} · ${ms(x.ms)}`:x.state==='run'?'enviando':x.state==='bad'?'':x.state==='cut'?'interrompida':run.on?'na fila':'não rodou'),
      x.state==='bad'?h('div',{class:'why'},x.tests.filter(t=>!t.ok).map(t=>h('div',{},t.text))):null))),
    h('div',{class:'line'},run.on?h('button',{class:'btn hot',onclick:()=>{run.stop=true;if(run.cur)running.get(run.cur)?.abort()}},'Parar'):h('button',{class:'btn hot',onclick:()=>runFolder(d)},'Rodar de novo'),
      run.on?null:h('button',{class:'btn',onclick:again},'Escolher requisições'),h('button',{class:'btn grow',onclick:closeDlg},'Fechar')));
  $('.runs').scrollTop=old;
}

/* ---------- lateral ---------- */
function tabs(host,list,active,pick){
  host.replaceChildren(...list.map(([id,label,n])=>h('button',{class:'tab',role:'tab','aria-selected':String(id===active),onclick:()=>pick(id)},label,n?h('i',{},String(n)):null)));
}
function renderTree(){
  tabs($('#sideTabs'),[['tree','Coleções'],['hist','Histórico']],ui.side,id=>{ui.side=id;renderTree()});
  $('#sideNew').hidden=ui.side!=='tree';
  const box=$('#tree'),q=$('#filter').value.trim().toLowerCase();box.replaceChildren();
  const hit=r=>(r.name+' '+r.url+' '+r.method).toLowerCase().includes(q);
  if(ui.side==='hist'){
    const list=S.history.filter(x=>hit(x.req));
    if(!list.length)box.append(h('div',{class:'empty'},q?'Nada encontrado.':'O que você enviar aparece aqui.'));
    let day='';
    for(const x of list){
      const d=new Date(x.at),today=new Date().toDateString(),label=d.toDateString()===today?'Hoje':d.toLocaleDateString('pt-BR');
      if(label!==day){day=label;box.append(h('div',{class:'day'},label))}
      box.append(h('div',{class:'row'+(ui.past===x.id?' on':''),tabindex:0,title:d.toLocaleString('pt-BR')+' · '+x.req.url,onkeydown:enter,onclick:()=>showPast(x)},
        h('span',{class:'m '+x.req.method},short(x.req.method)),h('span',{class:'nm'},x.req.name||x.req.url),h('span',{class:'at'},d.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})),h('span',{class:'s'+String(x.status)[0]},x.status||'erro')));
    }
    if(S.history.length)box.append(h('button',{class:'btn',style:'margin:12px 8px',onclick:()=>{S.history=[];ui.past=null;past.clear();savePast();save();renderTree();renderRes()}},'Limpar histórico'));
    return;
  }
  const walk=(parent,depth)=>{
    for(const i of S.items.filter(x=>x.parent===parent)){
      if(i.type==='dir'){
        if(q&&!inside(i.id).some(x=>x.type==='req'&&hit(x)))continue;
        box.append(row(i,depth));if(i.open||q)walk(i.id,depth+1);
      }else if(!q||hit(i))box.append(row(i,depth));
    }
  };
  walk(null,0);
  if(!box.children.length)box.append(h('div',{class:'empty'},q?'Nada encontrado.':'Nenhuma requisição ainda. Crie uma ou importe do Insomnia.'));
}
// Abre a requisição original, se ela ainda existir, e mostra ao lado a resposta daquele envio.
function showPast(x){
  if(x.from&&x.from!==S.active&&S.items.some(i=>i.id===x.from)){S.active=x.from;save();renderReq()}
  ui.past=x.id;renderTree();renderRes();
}
function pastBar(x,r){
  const now=r&&x.from===r.id&&responses.has(r.id);
  return h('div',{class:'past'},h('div',{},h('strong',{},'Resposta de '+new Date(x.at).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'})),h('span',{class:'from'},x.req.method+' '+x.req.url)),
    h('div',{class:'line'},h('button',{class:'btn',onclick:()=>{ui.past=null;renderTree();renderRes()}},now?'Ver a atual':'Fechar'),
      h('button',{class:'btn',title:'Cria uma requisição igual à que foi enviada naquela hora',onclick:()=>{const c={...structuredClone(x.req),id:uid(),parent:S.items.some(i=>i.type==='dir'&&i.id===x.req.parent)?x.req.parent:null};S.items.push(c);ui.side='tree';open(c.id);toast('Cópia criada nas coleções')}},'Criar cópia')));
}
const enter=e=>{if(e.key==='Enter'&&e.target===e.currentTarget)e.currentTarget.click()};
const short=m=>m==='DELETE'?'DEL':m==='OPTIONS'?'OPT':m;
const inside=id=>S.items.filter(x=>x.parent===id).flatMap(x=>[x,...(x.type==='dir'?inside(x.id):[])]);
function move(id,to){
  const it=S.items.find(x=>x.id===id);
  if(!it||id===to||inside(id).some(x=>x.id===to))return;
  it.parent=to;S.items=[...S.items.filter(x=>x!==it),it];save();renderTree();
}
// A ordem na lista é a ordem em que a pasta roda.
function swap(a,b){const x=S.items.indexOf(a),y=S.items.indexOf(b);S.items[x]=b;S.items[y]=a;save();renderTree()}
function row(i,depth){
  const dir=i.type==='dir';
  const e=h('div',{class:'row'+(i.id===S.active?' on':''),tabindex:0,draggable:'true',style:`padding-left:${8+depth*14}px`,onkeydown:enter,
    onclick:()=>{if(dir){i.open=!i.open;save();renderTree()}else open(i.id)},
    oncontextmenu:ev=>{ev.preventDefault();menu(i,ev.clientX,ev.clientY)},
    ondragstart:ev=>{ev.dataTransfer.setData('text/plain',i.id);ev.stopPropagation()},
    ondragover:ev=>{if(dir){ev.preventDefault();ev.stopPropagation();e.classList.add('drop')}},
    ondragleave:()=>e.classList.remove('drop'),
    ondrop:ev=>{if(dir){ev.preventDefault();ev.stopPropagation();i.open=true;move(ev.dataTransfer.getData('text/plain'),i.id)}}
  },
    dir?h('span',{class:'chev'+(i.open?' open':'')},'›'):h('span',{class:'m '+i.method},short(i.method)),
    h('span',{class:'nm'},i.name),
    h('button',{class:'more','aria-label':'Ações de '+i.name,onclick:ev=>{ev.stopPropagation();const b=ev.currentTarget.getBoundingClientRect();menu(i,b.left,b.bottom)}},'⋯'));
  return e;
}
function menu(i,x,y){
  const near=S.items.filter(x=>x.parent===i.parent),at=near.indexOf(i);
  popup([
    i.type==='dir'&&['Rodar pasta...',()=>runDlg(i)],
    i.type==='dir'&&['Nova requisição aqui',()=>{i.open=true;create(i.id)}],
    i.type==='dir'&&['Nova pasta aqui',()=>{i.open=true;createDir(i.id)}],
    i.type==='dir'&&['Exportar pasta...',()=>exportDlg(i.id)],
    ['Renomear',()=>rename(i)],
    i.type==='req'&&['Duplicar',()=>{const c={...structuredClone(i),id:uid(),name:i.name+' (cópia)'};S.items.splice(S.items.indexOf(i)+1,0,c);open(c.id)}],
    i.type==='req'&&['Copiar como cURL',()=>copyCurl(i)],
    at>0&&['Mover para cima',()=>swap(i,near[at-1])],
    at<near.length-1&&['Mover para baixo',()=>swap(i,near[at+1])],
    i.parent&&['Mover para a raiz',()=>move(i.id,null)],
    ['Excluir',()=>remove(i),'del']],x,y);
}
function popup(list,x,y){
  $('.menu')?.remove();
  const m=h('div',{class:'menu'},list.filter(Boolean).map(([label,fn,cls])=>h('button',{class:cls,onclick:()=>{m.remove();fn()}},label)));
  document.body.append(m);
  m.style.left=Math.min(x,innerWidth-m.offsetWidth-8)+'px';m.style.top=Math.min(y,innerHeight-m.offsetHeight-8)+'px';
  m.querySelector('button').focus();
}
addEventListener('pointerdown',e=>{const m=$('.menu');if(m&&!m.contains(e.target))m.remove()});
function open(id){S.active=id;ui.past=null;save();renderTree();renderReq();renderRes()}
function create(parent=null){const r=newReq({parent});S.items.push(r);open(r.id);$('#url').focus()}
function createDir(parent=null){const d={id:uid(),type:'dir',parent,name:'Nova pasta',open:true};S.items.push(d);save();renderTree();rename(d)}
function modal(title,...kids){const d=$('#dlg');d.className='';d.replaceChildren(h('h2',{},title),h('div',{class:'stack'},...kids));if(!d.open)d.showModal();return d}
const closeDlg=()=>$('#dlg').close();
function rename(i){
  const inp=h('input',{value:i.name,'aria-label':'Nome'});
  const ok=()=>{i.name=inp.value.trim()||i.name;save();closeDlg();renderTree();if(i.id===S.active)renderReq()};
  inp.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();ok()}});
  modal('Renomear',inp,h('div',{class:'line'},h('button',{class:'btn hot',onclick:ok},'Salvar'),h('button',{class:'btn',onclick:closeDlg},'Cancelar')));inp.select();
}
function remove(i){
  const kids=i.type==='dir'?inside(i.id):[];
  modal(`Excluir "${i.name}"?`,h('p',{class:'note'},kids.length?`Isso apaga também ${kids.length} ${kids.length>1?'itens':'item'} dentro da pasta. Não dá para desfazer.`:'Não dá para desfazer.'),
    h('div',{class:'line'},h('button',{class:'btn hot',onclick:()=>{
      const gone=new Set([i.id,...kids.map(k=>k.id)]);S.items=S.items.filter(x=>!gone.has(x.id));
      for(const x of scopes())if(gone.has(x.token.req))x.token=null;
      if(gone.has(S.active))S.active=S.items.find(x=>x.type==='req')?.id||null;
      closeDlg();open(S.active);
    }},'Excluir'),h('button',{class:'btn',onclick:closeDlg},'Cancelar')));
}

/* ---------- editor da requisição ---------- */
function kv(list,{form=false,onchange=()=>{},kp='nome',vp='valor'}={}){
  const g=h('div',{class:'kv'+(form?' form':'')});
  const changed=()=>{save();onchange()};
  const draw=()=>{
    g.replaceChildren();
    [...list,null].forEach(p=>{
      const add=(f,val)=>{const n={id:uid(),k:'',v:'',on:true};n[f]=val;list.push(n);changed();const at=list.length-1;draw();const el=g.querySelectorAll(f==='k'?'.ik':'.iv')[at];el.focus();el.setSelectionRange?.(val.length,val.length)};
      const inp=(f,ph)=>h('input',{class:(f==='k'?'ik':'iv')+(p&&!p.on?' off':''),value:p?.[f]??'',placeholder:ph,'aria-label':ph,spellcheck:'false',oninput:e=>{if(p){p[f]=e.target.value;changed()}else add(f,e.target.value)}});
      g.append(p?h('input',{type:'checkbox',checked:p.on,'aria-label':'Ativo',onchange:e=>{p.on=e.target.checked;changed();draw()}}):h('span'),inp('k',kp));
      if(p?.file){
        const f=files.get(p.id);
        const pick=h('input',{type:'file',hidden:true,onchange:async e=>{const x=e.target.files[0];if(!x)return;files.set(p.id,{name:x.name,type:x.type,b64:b64(new Uint8Array(await x.arrayBuffer()))});draw()}});
        g.append(h('button',{class:'btn iv',style:'overflow:hidden;text-overflow:ellipsis',onclick:()=>pick.click()},f?f.name:'Escolher arquivo',pick));
      }else g.append(inp('v',vp));
      if(form)g.append(p?h('select',{'aria-label':'Tipo',style:'padding:0 20px 0 6px;background-position:right 6px center',onchange:e=>{p.id??=uid();p.file=e.target.value==='file';changed();draw()}},h('option',{value:'text'},'Texto'),h('option',{value:'file',selected:!!p.file},'Arquivo')):h('span'));
      g.append(p?h('button',{class:'x','aria-label':'Remover',onclick:()=>{list.splice(list.indexOf(p),1);changed();draw()}},'✕'):h('span'));
    });
  };
  draw();return g;
}
// Pinta o JSON enquanto a pessoa digita, mesmo incompleto. {{variáveis}} ganham cor própria.
function paintJson(text){
  const out=document.createDocumentFragment(),re=/("(?:\\.|[^"\\\n])*"?)(\s*:)?|(\{\{\s*[\w.-]+\s*\}\})|\b(true|false|null)\b|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;
  const span=(c,t)=>out.append(h('span',{class:c},t));let i=0,m;
  while(m=re.exec(text)){
    if(m.index>i)out.append(text.slice(i,m.index));i=re.lastIndex;
    if(m[1]){for(const t of m[1].split(/(\{\{\s*[\w.-]+\s*\}\})/))if(t)span(/^\{\{.*\}\}$/.test(t)?'jv':m[2]?'jk':'js',t);if(m[2])out.append(m[2])}
    else span(m[3]?'jv':m[4]?'jb':'jn',m[0]);
  }
  out.append(text.slice(i)+'\n');return out;
}
function area(obj,key,ph,json){
  let paint=()=>{};
  const changed=()=>{obj[key]=t.value;save();badge();paint()};
  const t=h('textarea',{value:obj[key]||'',placeholder:ph,'aria-label':ph,spellcheck:'false',oninput:changed,onkeydown:e=>{
    if(e.key==='Tab'&&!e.shiftKey&&!e.ctrlKey){e.preventDefault();t.setRangeText('  ',t.selectionStart,t.selectionEnd,'end');changed()}}});
  if(!json)return t;
  const back=h('pre',{'aria-hidden':'true'}),box=h('div',{class:'ed'},back,t);
  // A largura exclui a barra de rolagem, para as duas camadas quebrarem a linha no mesmo ponto.
  const align=()=>{back.style.width=t.clientWidth+2+'px';back.style.transform=`translateY(${-t.scrollTop}px)`};
  paint=()=>{const big=t.value.length>60000;box.classList.toggle('plain',big);back.replaceChildren(big?'':paintJson(t.value));align()};
  t.addEventListener('scroll',align);new ResizeObserver(align).observe(t);paint();
  return box;
}
const field=(label,obj,key,o={})=>h('label',{class:'field'},label,h('input',{value:obj[key]||'',type:o.type||'text',placeholder:o.ph||'',autocomplete:'off',spellcheck:'false',oninput:e=>{obj[key]=e.target.value;save();preview()}}));
const sel=(val,opts,fn,label)=>{const s=h('select',{'aria-label':label,onchange:e=>fn(e.target.value)},opts.map(([v,t])=>h('option',{value:v},t)));s.value=val;return s};
function preview(){
  const r=cur(),e=$('#resolved');if(!r||!e)return;
  let p;try{p=build(r)}catch{return}
  e.classList.toggle('miss',p.miss.size>0);
  e.textContent=p.miss.size?'Sem valor neste ambiente: '+[...p.miss].join(', '):r.url?p.url:'';e.title=e.textContent;
}
function badge(){
  const r=cur(),n=l=>l.filter(x=>x.on&&x.k).length;
  tabs($('#reqTabs'),[['params','Query',n(r.params)],['headers','Headers',n(r.headers)],['auth','Auth',(r.auth.type==='inherit'?scopeFor(r):r.auth.type!=='none')&&'●'],['body','Body',r.body.type!=='none'&&'●'],['save','Variáveis',r.save?.length],['tests','Testes',r.checks?.length]],ui.tab,id=>{ui.tab=id;badge();renderPane()});
  preview();
}
function renderReq(){
  const r=cur(),s=$('#reqSec');
  if(!r){s.replaceChildren(h('div',{class:'idle'},h('strong',{},'Nenhuma requisição aberta'),h('button',{class:'btn hot',style:'margin-top:12px',onclick:()=>create()},'Nova requisição')));return}
  const m=sel(r.method,METHODS.map(x=>[x,x]),v=>{r.method=v;m.className=v;save();renderTree()},'Método');m.className=r.method;
  s.replaceChildren(
    h('div',{class:'bar'},
      h('input',{class:'name',value:r.name,'aria-label':'Nome da requisição',oninput:e=>{r.name=e.target.value;save();renderTree()}}),
      h('div',{class:'launch'},m,h('input',{id:'url',value:r.url,placeholder:'localhost:3000/api ou cole um cURL','aria-label':'URL',spellcheck:'false',autocomplete:'off',
        oninput:e=>{r.url=e.target.value;save();preview()},onkeydown:e=>{if(e.key==='Enter'&&!e.ctrlKey&&!e.metaKey)send()},
        onpaste:e=>{const t=e.clipboardData.getData('text');if(/^\s*curl\s/i.test(t)){e.preventDefault();try{const c=fromCurl(t);Object.assign(r,{method:c.method,url:c.url,headers:c.headers,params:[],auth:c.auth,body:c.body});save();renderTree();renderReq();toast('cURL importado')}catch(x){toast(x.message)}}}}),
        h('button',{id:'send',onclick:send},'Enviar')),
      h('div',{class:'resolved',id:'resolved'})),
    h('div',{class:'tabs',role:'tablist',id:'reqTabs'}),h('div',{class:'pane',id:'pane'}));
  badge();renderPane();renderSend();
}
function renderPane(){
  const r=cur(),p=$('#pane'),t=ui.tab;p.replaceChildren();
  if(t==='params')p.append(kv(r.params,{onchange:badge}));
  if(t==='headers')p.append(kv(r.headers,{onchange:badge,kp:'header'}));
  if(t==='save')p.append(savePane(r));
  if(t==='tests')p.append(testsPane(r));
  if(t==='auth'){
    const a=r.auth;
    p.append(h('label',{class:'field'},'Tipo',sel(a.type,[['inherit','Herdar da pasta'],['none','Sem autenticação'],['bearer','Bearer token'],['basic','Basic'],['apikey','API key']],v=>{a.type=v;if(v==='apikey')a.in??='header';save();badge();renderPane()},'Tipo de autenticação')));
    if(a.type==='inherit')p.append(inheritPane(r));
    if(a.type==='bearer')p.append(field('Token',a,'token'),field('Prefixo',a,'prefix',{ph:'Bearer'}));
    if(a.type==='basic')p.append(field('Usuário',a,'user'),field('Senha',a,'pass',{type:'password'}));
    if(a.type==='apikey')p.append(field('Nome',a,'key',{ph:'X-API-Key'}),field('Valor',a,'value'),h('label',{class:'field'},'Enviar em',sel(a.in,[['header','Header'],['query','Query']],v=>{a.in=v;save();preview()},'Enviar em')));
  }
  if(t==='body'){
    const b=r.body,txt=['json','xml','text','graphql'].includes(b.type);
    p.append(h('div',{class:'line'},sel(b.type,[['none','Sem corpo'],['json','JSON'],['graphql','GraphQL'],['urlencoded','Form URL encoded'],['multipart','Multipart (arquivos)'],['xml','XML'],['text','Texto']],v=>{b.type=v;if(v==='graphql'&&r.method==='GET'){r.method='POST';save();renderTree();renderReq();return}save();badge();renderPane()},'Tipo do corpo'),
      b.type==='json'&&h('button',{class:'btn grow',onclick:()=>{try{b.text=JSON.stringify(JSON.parse(b.text),null,2);save();renderPane()}catch(e){toast('JSON inválido: '+e.message)}}},'Formatar')));
    if(txt)p.append(area(b,'text',b.type==='graphql'?'query { ... }':'Corpo da requisição',b.type==='json'));
    if(b.type==='graphql')p.append(area(b,'vars','Variáveis em JSON (opcional)',true));
    if(b.type==='urlencoded')p.append(kv(b.form,{onchange:badge}));
    if(b.type==='multipart')p.append(kv(b.form,{form:true,onchange:badge}));
  }
}

/* ---------- resposta ---------- */
const ms=n=>n<1000?(n<10?n.toFixed(1):Math.round(n))+' ms':(n/1000).toFixed(2)+' s';
const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
function phases(t){
  const out=[];let p=0;
  for(const[k,label,c]of[['dns','DNS','var(--violet)'],['tcp','Conexão','var(--ice)'],['tls','TLS','var(--warn)'],['ttfb','Espera','var(--hot)'],['end','Download','var(--ok)']])
    if(t[k]!=null){out.push([label,Math.max(0,t[k]-p),c]);p=t[k]}
  return out;
}
// Colore o JSON e, nos valores, guarda o caminho até o valor para o clique.
function colorJson(text,onpick){
  const pre=h('pre'),re=/("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([{}[\],])/g,at=new WeakMap(),st=[];
  let i=0,m;
  while(m=re.exec(text)){
    if(m.index>i)pre.append(text.slice(i,m.index));
    i=re.lastIndex;const top=st.at(-1);
    if(m[5]){
      if(m[5]==='{')st.push({k:null});else if(m[5]==='[')st.push({k:0});else if(m[5]===',')typeof top.k==='number'&&top.k++;else st.pop();
      pre.append(m[5]);continue;
    }
    const e=h('span',{class:m[1]?(m[2]?'jk':'js'):m[3]?'jb':'jn'},m[1]||m[0]);pre.append(e);
    if(m[2]){top.k=JSON.parse(m[1]);pre.append(m[2])}
    else if(m[0]!=='null'&&m[1]!=='""'&&st.length&&onpick){e.classList.add('tk');e.title='Clique para usar este valor';at.set(e,[st.map(x=>x.k),m[1]?JSON.parse(m[1]):{raw:m[0]}])}
  }
  pre.append(text.slice(i));
  pre.addEventListener('click',ev=>{const d=at.get(ev.target);if(d&&String(getSelection())==='')onpick(d[0],d[1],ev)});
  return pre;
}
// Reindenta sem JSON.parse para não arredondar números grandes.
function prettyJson(s){
  JSON.parse(s);let o='',d=0,q=false;const nl=()=>'\n'+'  '.repeat(d);
  for(let i=0;i<s.length;i++){const c=s[i];
    if(q){o+=c;if(c==='\\')o+=s[++i];else if(c==='"')q=false;continue}
    if(c==='"'){q=true;o+=c}
    else if(/\s/.test(c))continue;
    else if(c==='{'||c==='['){let j=i+1;while(/\s/.test(s[j]))j++;if(s[j]==='}'||s[j]===']'){o+=c+s[j];i=j}else{d++;o+=c+nl()}}
    else if(c==='}'||c===']'){d--;o+=nl()+c}
    else if(c===',')o+=c+nl();
    else if(c===':')o+=': ';
    else o+=c;
  }
  return o;
}
/* ---------- buscar na resposta ---------- */
let hits=[],hitAt=0;
const canMark=typeof Highlight==='function'&&!!CSS.highlights;
function findBar(pane){
  const inp=h('input',{id:'find',value:ui.find||'',placeholder:'Buscar na resposta','aria-label':'Buscar na resposta',spellcheck:'false',autocomplete:'off',oninput:e=>{ui.find=e.target.value;runFind(pane)},
    onkeydown:e=>{if(e.key==='Enter'&&!e.ctrlKey&&!e.metaKey){e.preventDefault();step(pane,e.shiftKey?-1:1)}if(e.key==='Escape'&&inp.value){e.stopPropagation();inp.value=ui.find='';runFind(pane)}}});
  return h('div',{class:'find'},inp,h('span',{class:'count',role:'status'}),h('button',{class:'btn','aria-label':'Resultado anterior',title:'Anterior (Shift+Enter)',onclick:()=>step(pane,-1)},'↑'),h('button',{class:'btn','aria-label':'Próximo resultado',title:'Próximo (Enter)',onclick:()=>step(pane,1)},'↓'));
}
function runFind(pane,quiet=false){
  hits=[];hitAt=0;const pre=pane.querySelector('pre'),q=ui.find||'';
  if(q&&pre){
    // O JSON colorido é feito de muitos pedaços: a busca corre no texto inteiro e depois acha os pedaços.
    const nodes=[],w=document.createTreeWalker(pre,NodeFilter.SHOW_TEXT);let all='';
    while(w.nextNode()){nodes.push([all.length,w.currentNode]);all+=w.currentNode.data}
    const re=new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'giu');let i=0,m;
    const point=(pos,end)=>{while(i<nodes.length-1&&(end?nodes[i+1][0]<pos:nodes[i+1][0]<=pos))i++;return[nodes[i][1],pos-nodes[i][0]]};
    while(hits.length<5000&&(m=re.exec(all))){const g=document.createRange();g.setStart(...point(m.index,false));g.setEnd(...point(m.index+m[0].length,true));hits.push(g)}
  }
  mark(pane,quiet);
}
function step(pane,d){if(!hits.length)return;hitAt=(hitAt+d+hits.length)%hits.length;mark(pane)}
function mark(pane,quiet=false){
  const c=pane.querySelector('.find .count'),g=hits[hitAt];
  if(c){c.textContent=!ui.find?'':g?`${hitAt+1} de ${hits.length}${hits.length===5000?'+':''}`:'Nada';c.classList.toggle('none',!!ui.find&&!g)}
  if(canMark){CSS.highlights.delete('achado');CSS.highlights.delete('atual');if(g){CSS.highlights.set('achado',new Highlight(...hits));const now=new Highlight(g);now.priority=1;CSS.highlights.set('atual',now)}}
  if(!g||quiet)return;
  if(!canMark){const sl=getSelection();sl.removeAllRanges();sl.addRange(g);$('#find')?.focus()}
  const b=g.getBoundingClientRect(),p=pane.getBoundingClientRect();
  if(b.top<p.top+20||b.bottom>p.bottom-20)pane.scrollTop+=b.top-p.top-p.height/3;
}
function tested(r,x){
  if(!r.checks?.length)return'';
  const v=verdict(r,x),bad=v.filter(t=>!t.ok);
  return h('p',{class:'said'+(bad.length?' failed':'')},bad.length?`${bad.length} de ${v.length} ${v.length===1?'teste falhou':'testes falharam'}. ${bad[0].text}.`:v.length===1?'O teste passou.':`Os ${v.length} testes passaram.`);
}
function renderRes(){
  const s=$('#resSec'),old=ui.past&&S.history.find(q=>q.id===ui.past),bar=old?pastBar(old,cur()):'';
  // Uma resposta antiga é só leitura: não cria token, teste nem variável.
  const r=old?null:cur(),x=old?recall(old.id):r&&responses.get(r.id);
  if(old&&!x){s.replaceChildren(bar,h('div',{class:'idle'},h('strong',{},'Resposta não guardada'),h('span',{},'Ela é de antes desta versão, saiu por falta de espaço ou a opção estava desligada.')));return}
  if(!x){s.replaceChildren(h('div',{class:'idle'},$('.brand svg').cloneNode(true),h('strong',{},'Pronto para enviar'),h('span',{},'A resposta aparece aqui. Use ',h('kbd',{},'Ctrl'),' ',h('kbd',{},'Enter'),' de qualquer campo.')));return}
  if(x.error){s.replaceChildren(bar,h('div',{class:'status'},h('span',{class:'code s0'},'Falhou'),x.code?h('span',{class:'meta'},x.code):null),h('div',{class:'pane'},h('p',{style:'margin:0;overflow-wrap:anywhere'},x.error),x.login&&S.items.some(i=>i.id===x.login)?h('div',{},h('button',{class:'btn',onclick:()=>open(x.login)},'Abrir login')):''));return}
  const ct=(x.headers.find(([k])=>k.toLowerCase()==='content-type')?.[1]||'').toLowerCase();
  const cookies=x.headers.filter(([k])=>k.toLowerCase()==='set-cookie');
  const ph=phases(x.t),pane=h('div',{class:'pane'}),tb=h('div',{class:'tabs',role:'tablist'});
  s.replaceChildren(bar,
    h('div',{class:'status'},h('span',{class:'code s'+String(x.status)[0]},String(x.status)),h('span',{},x.statusText),h('span',{class:'meta'},h('span',{},ms(x.total)),h('span',{},size(x.size)))),
    h('div',{class:'traj'},h('div',{class:'track','aria-hidden':'true'},ph.map(([,n,c],i)=>h('span',{style:`flex:${Math.max(n,.01)} 1 0;background:${c};animation-delay:${i*60}ms`}))),
      h('div',{class:'legend'},ph.map(([l,n,c])=>h('span',{},h('i',{style:'background:'+c}),l,h('b',{},ms(n)))))),
    x.note?h('p',{class:'said'},x.note):'',x.saved?h('p',{class:'said'},x.saved):'',x.lost?h('p',{class:'said lost'},x.lost):'',r?tested(r,x):'',tb,pane);
  const draw=()=>{
    tabs(tb,[['body','Resposta'],['headers','Headers',x.headers.length],['cookies','Cookies',cookies.length],['trace','Enviado']],ui.rtab,id=>{ui.rtab=id;draw()});
    pane.replaceChildren();
    if(ui.rtab==='headers')pane.append(h('div',{class:'hd'},x.headers.flatMap(([k,v])=>[h('span',{},k),h('span',{class:'tk',title:'Clique para usar este valor',onclick:ev=>{if(String(getSelection())==='')popup([r&&['Guardar em uma variável...',()=>saveVarDlg(r,'header',[k],x)],['Copiar valor',()=>copy(v)]],ev.clientX,ev.clientY)}},v)])));
    if(ui.rtab==='cookies')pane.append(cookies.length?h('div',{class:'stack'},cookies.map(c=>h('pre',{},c[1]))):h('p',{class:'note'},'Esta resposta não definiu cookies.'));
    if(ui.rtab==='trace')pane.append(h('div',{class:'stack'},x.hops.map(q=>h('pre',{},`${q.method} ${q.url}  →  ${q.status}`))),h('div',{class:'hd'},x.sent.flatMap(([k,v])=>[h('span',{},k),h('span',{},v)])));
    if(ui.rtab!=='body')return;
    if(x.big)return pane.append(h('p',{class:'note'},`O corpo tinha ${size(x.size)}. O histórico guarda até ${size(KEEP_ONE)} por resposta.`));
    if(!x.bytes.length)return pane.append(h('p',{class:'note'},'Resposta sem corpo.'));
    const img=/^image\//.test(ct),html=ct.includes('html');
    const ext=ct.includes('json')?'json':html?'html':img?ct.split('/')[1].split(/[;+]/)[0]:ct.includes('xml')?'xml':ct.startsWith('text')?'txt':'bin';
    if(r&&ct.includes('json')&&x.status>=200&&x.status<300&&!isLogin(r)&&x.text.length<400000){
      let j,f;try{j=JSON.parse(x.text);f=findToken(j)}catch{}
      const d=folders(r)[0];
      if(f&&scopeFor(r)===null)pane.append(h('div',{class:'hint'},h('span',{},'Achei um token em ',h('code',{},showPath(f))),h('button',{class:'btn hot',onclick:()=>d?useToken(d,r,f,x):pickScope(r,f,x)},d?`Usar na pasta ${scopeName(d)}`:'Usar em uma pasta')));
    }
    pane.append(h('div',{class:'line'},sel(ui.view,[['pretty',img||html?'Visualizar':'Formatado'],['raw','Bruto']],v=>{ui.view=v;draw()},'Modo de exibição'),
      h('button',{class:'btn grow',onclick:()=>copy(x.text)},'Copiar'),h('button',{class:'btn',onclick:()=>download('resposta.'+ext,x.bytes)},'Baixar')));
    if(ui.view==='raw'||!(img||html))pane.append(findBar(pane));
    const show=pre=>{pane.append(pre);runFind(pane,true)};
    if(ui.view==='pretty'){
      if(img)return pane.append(h('img',{src:`data:${ct.split(';')[0]};base64,${b64(x.bytes)}`,alt:'Imagem da resposta'}));
      if(html)return pane.append(h('iframe',{sandbox:'',srcdoc:x.text,title:'Prévia do HTML'}));
      if(x.text.length<400000)try{return show(colorJson(prettyJson(x.text),(path,val,ev)=>r?tokenMenu(r,path,val,x,ev.clientX,ev.clientY):popup([['Copiar valor',()=>copy(typeof val==='string'?val:val.raw)]],ev.clientX,ev.clientY)))}catch{}
    }
    show(h('pre',{},x.text.length>2e6?x.text.slice(0,2e6)+'\n\n[cortado na tela; use Baixar para ver tudo]':x.text));
  };
  draw();
}

/* ---------- cURL ---------- */
const q1=s=>"'"+String(s).replace(/'/g,"'\\''")+"'";
function copyCurl(r){
  const x=scopeFor(r),t=x&&cached(x,S.env);
  let p;try{p=build(r,{token:t?.v})}catch(e){return toast(e.message)}
  const o=[`curl -X ${p.method} ${q1(p.url)}`];
  if(p.body?.kind==='text'&&!p.headers.some(([k])=>k.toLowerCase()==='content-type'))o.push('-H '+q1('Content-Type: '+p.body.type));
  for(const[k,v]of p.headers)o.push('-H '+q1(k+': '+v));
  if(p.body?.kind==='text')o.push('--data-raw '+q1(p.body.text));
  if(p.body?.kind==='multipart')for(const x of p.body.parts)o.push(x.b64!=null?'-F '+q1(x.name+'=@'+x.filename):'--form-string '+q1(x.name+'='+x.value));
  copy(o.join(' \\\n  ')).then(()=>{if(x&&!t)toast('Copiado sem o token, porque o login ainda não rodou')});
}
function shell(s){
  const out=[];let w='',has=false,i=0;s=s.replace(/\\\r?\n/g,' ');
  while(i<s.length){const c=s[i];
    if(/\s/.test(c)){if(has){out.push(w);w='';has=false}i++}
    else if(c==="'"){const j=s.indexOf("'",i+1);if(j<0)throw new Error('Aspas abertas no cURL');w+=s.slice(i+1,j);has=true;i=j+1}
    else if(c==='$'&&s[i+1]==="'"){i+=2;has=true;while(i<s.length&&s[i]!=="'"){if(s[i]==='\\'){const n=s[i+1];if(n==='u'){w+=String.fromCharCode(parseInt(s.slice(i+2,i+6),16));i+=6;continue}w+={n:'\n',t:'\t',r:'\r'}[n]??n;i+=2}else w+=s[i++]}i++}
    else if(c==='"'){i++;has=true;while(i<s.length&&s[i]!=='"'){if(s[i]==='\\'&&'"\\$`'.includes(s[i+1]))i++;w+=s[i++]}i++}
    else{if(c==='\\')i++;w+=s[i++]??'';has=true}
  }
  if(has)out.push(w);return out;
}
function fromCurl(text){
  const a=shell(text.trim()),r=newReq({name:'Importada do cURL'}),data=[],form=[];let method,get=false,json=false;
  const alias={X:'request',H:'header',d:'data',u:'user',F:'form',b:'cookie',A:'user-agent',e:'referer',G:'get'};
  const takes=new Set(['request','header','data','data-raw','data-binary','data-ascii','data-urlencode','json','user','form','form-string','cookie','user-agent','referer','url','output','max-time','connect-timeout','proxy','o','m','x','w','c','K','T','E']);
  const add=(k,v)=>r.headers.push({k,v,on:true});
  for(let i=1;i<a.length;i++){
    let t=a[i],val;
    if(!t.startsWith('-')||t==='-'){r.url=t;continue}
    let n;
    if(t.startsWith('--')){n=t.slice(2);const e=n.indexOf('=');if(e>0){val=n.slice(e+1);n=n.slice(0,e)}}
    else{let f=t.slice(1);while(f.length>1&&!takes.has(alias[f[0]]||f[0]))f=f.slice(1);n=alias[f[0]]||f[0];if(f.length>1)val=f.slice(1)}
    if(takes.has(n)&&val===undefined)val=a[++i]??'';
    if(n==='request')method=val.toUpperCase();
    else if(n==='header'){const j=val.indexOf(':');if(j>0)add(val.slice(0,j).trim(),val.slice(j+1).trim())}
    else if(n==='json'){json=true;data.push(val)}
    else if(n.startsWith('data'))data.push(val);
    else if(n==='form'||n==='form-string'){const j=val.indexOf('='),v=val.slice(j+1),f=n==='form'&&v[0]==='@';form.push({id:uid(),k:val.slice(0,j),v:f?'':v,on:true,file:f})}
    else if(n==='user'){const j=val.indexOf(':');r.auth={type:'basic',user:j<0?val:val.slice(0,j),pass:j<0?'':val.slice(j+1)}}
    else if(n==='cookie')add('Cookie',val);
    else if(n==='user-agent')add('User-Agent',val);
    else if(n==='referer')add('Referer',val);
    else if(n==='url')r.url=val;
    else if(n==='get')get=true;
    else if(n==='head'||n==='I')method='HEAD';
  }
  if(!r.url)throw new Error('Não achei a URL nesse cURL');
  if(data.length&&get)r.url+=(r.url.includes('?')?'&':'?')+data.join('&');
  else if(data.length){
    const ct=(r.headers.find(x=>x.k.toLowerCase()==='content-type')?.v||'').toLowerCase(),s=data.join('&');
    let isJson=json||ct.includes('json');
    if(!ct&&!isJson)add('Content-Type','application/x-www-form-urlencoded');
    r.body={...r.body,type:isJson?'json':'text',text:s};
  }
  if(form.length)r.body={...r.body,type:'multipart',form};
  r.method=METHODS.includes(method)?method:(data.length&&!get)||form.length?'POST':'GET';
  try{r.name=new URL(/:\/\//.test(r.url)?r.url:'http://'+r.url).pathname}catch{}
  return r;
}

/* ---------- exportar ---------- */
const SEALED=/^\s*FULVO-EXPORT-\d/,passInput=ph=>h('input',{type:'password',placeholder:ph,'aria-label':ph,autocomplete:'new-password'}),onEnter=(el,f)=>el.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();f()}});
// Uma pasta leva só as variáveis que ela usa, para não vazar as de outras APIs.
function exportSet(id){
  if(!id)return{items:S.items,envs:S.envs,token:S.token,name:'Fulvo'};
  const d=S.items.find(i=>i.id===id),items=[{...d,parent:null},...inside(id)],need=new Set(),scan=t=>{for(const m of t.matchAll(VAR))if(!need.has(m[1])){need.add(m[1]);for(const e of S.envs)for(const v of e.vars)if(v.k===m[1])scan(String(v.v))}};
  scan(JSON.stringify(items));for(const i of items)for(const x of i.save||[])need.add(x.name);
  return{items,envs:S.envs.map(e=>({...e,vars:e.vars.filter(v=>need.has(v.k))})).filter(e=>e.vars.length),token:null,name:d.name};
}
const hex32=()=>[...crypto.getRandomValues(new Uint8Array(16))].map(x=>x.toString(16).padStart(2,'0')).join('');
function exportDlg(what=null){
  const dirs=S.items.filter(i=>i.type==='dir').map(d=>[d.id,[...folders(d).reverse(),d].map(f=>f.name).join(' / ')]);
  let id=typeof what==='string'?what:'',kind='sealed',keep=false,busy=false;
  const a=passInput('Senha'),b=passInput('Repita a senha'),err=h('p',{class:'s5',style:'margin:0',hidden:true}),fail=m=>{err.textContent=m;err.hidden=false};
  const about=h('p',{class:'note'}),extra=h('div',{class:'stack'}),go=h('button',{class:'btn hot',onclick:()=>run()},'Exportar');
  const draw=()=>{
    err.hidden=true;extra.replaceChildren();
    about.textContent={sealed:'Um arquivo criptografado com esta senha. Ela é pedida na hora de importar e não dá para recuperar.',json:'Um arquivo aberto do Fulvo. Quem abrir lê seus tokens e senhas.',insomnia:'Um YAML para abrir no Insomnia. O arquivo não é criptografado, e os testes do Fulvo não vão junto.'}[kind];
    if(kind==='sealed')extra.append(a,b);
    if(kind==='insomnia')extra.append(h('label',{class:'line'},h('input',{type:'checkbox',checked:keep,onchange:e=>keep=e.target.checked}),'Incluir tokens e senhas'),h('p',{class:'note'},'Sem marcar, saem em branco os campos de autenticação e as variáveis com nome de segredo. Uma senha escrita no corpo ou na URL vai junto.'));
  };
  const run=async()=>{
    if(busy)return;err.hidden=true;const pass=a.value.normalize('NFC');
    if(kind==='sealed'){
      if([...pass].length<8)return fail('Use pelo menos 8 caracteres.');
      if(pass!==b.value.normalize('NFC'))return fail('As duas senhas estão diferentes.');
    }
    const x=exportSet(id),file=id?cleanName(x.name)||'pasta':'fulvo-export';busy=true;
    try{
      let text,done,ext;
      if(kind==='insomnia'){
        const o=toInsomnia5(id?x.items.slice(1):x.items,x.envs,{name:x.name,keep,rootToken:id?x.items[0].token:x.token,hex:hex32});
        text=jsyaml.dump(o.doc,{lineWidth:-1,noRefs:true});ext='.insomnia.yaml';done='Exportado para o Insomnia.'+(o.hidden?` Deixei em branco ${o.hidden} ${o.hidden===1?'valor secreto':'valores secretos'}.`:'');
      }else{
        text=JSON.stringify({fulvo:1,items:x.items,envs:x.envs},null,2);ext='.json';done='Exportado sem senha. O arquivo mostra seus tokens e senhas.';
        if(kind==='sealed'){text=await call('seal_export',{password:pass,text});ext='.fulvo';done='Exportado e criptografado.'}
      }
      if(await download(file+ext,text)){closeDlg();toast(done)}
    }catch(e){fail('Não consegui exportar: '+(e.message||e))}
    finally{busy=false}
  };
  for(const x of[a,b])onEnter(x,run);
  modal('Exportar',h('label',{class:'field'},'O quê',sel(id,[['','Tudo'],...dirs],v=>id=v,'O que exportar')),
    h('label',{class:'field'},'Formato',sel(kind,[['sealed','Fulvo, com senha'],['json','Fulvo, sem senha'],['insomnia','Insomnia (YAML)']],v=>{kind=v;draw()},'Formato')),about,extra,err,
    h('div',{class:'line'},go,h('button',{class:'btn grow',onclick:closeDlg},'Cancelar')));
  draw();a.focus();
}

/* ---------- importar ---------- */
const pairs=l=>(Array.isArray(l)?l:[]).map(p=>({id:uid(),k:String(p.name??p.key??''),v:String(p.value??''),on:!p.disabled,...(p.type==='file'?{file:true}:{})}));
function bodyFrom(mime,text,form){
  mime=(mime||'').toLowerCase();const b={type:'none',text:text||'',form:pairs(form),vars:''};
  if(mime.includes('graphql')){b.type='graphql';try{const g=JSON.parse(text);b.text=g.query||'';b.vars=g.variables?(typeof g.variables==='string'?g.variables:JSON.stringify(g.variables,null,2)):''}catch{}}
  else if(mime.includes('multipart'))b.type='multipart';
  else if(mime.includes('urlencoded'))b.type=b.form.length||!text?'urlencoded':'text';
  else if(text)b.type=mime.includes('json')?'json':mime.includes('xml')?'xml':'text';
  return b;
}
const flat=(o,p='')=>Object.entries(o||{}).flatMap(([k,v])=>v&&typeof v==='object'&&!Array.isArray(v)?flat(v,p+k+'.'):[{k:p+k,v:typeof v==='string'?v:JSON.stringify(v),on:true}]);
function importText(text,source=''){
  text=text.trim();
  if(/^curl\s/i.test(text)){const r=fromCurl(text);S.items.push(r);return{n:1,id:r.id}}
  let d;
  try{d=JSON.parse(text)}catch{
    if(/^\s*["']?(openapi|swagger)["']?\s*:/m.test(text)||/insomnia(\.rest)?\/5/.test(text))try{d=jsyaml.load(text,{schema:jsyaml.CORE_SCHEMA})}catch(e){throw new Error('O YAML tem um erro: '+(e.reason||e.message)+(e.mark?` (linha ${e.mark.line+1})`:''))}
  }
  if(d===undefined){
    throw new Error('Não reconheci o formato. Aceito cURL, OpenAPI (JSON ou YAML) e arquivos do Fulvo, do Insomnia ou do Postman v2.');
  }
  const items=[],envs=[];let tip='';
  if(isOpenApi(d)){
    const x=fromOpenApi(d,{uid,newReq},source);items.push(...x.items);envs.push(...x.envs);
    tip=x.guessed?' O arquivo não diz o endereço da API: ajuste base_url em Ambientes.':'';
    if(x.blank.length)tip+=' Preencha '+x.blank.slice(0,4).join(', ')+' em Ambientes.';
  }else if(isInsomnia5(d)){
    const x=fromInsomnia5(d,{uid,newReq,pairs,bodyFrom});items.push(...x.items);envs.push(...x.envs);
    if(x.notes.length)tip=' Não trouxe por completo: '+x.notes.join(', ')+'.';
  }else if(d.fulvo||d.vortice){
    const map=new Map(d.items.map(i=>[i.id,uid()]));
    for(const i of d.items)items.push(i.type==='dir'?{...i,id:map.get(i.id),parent:map.get(i.parent)||null,token:i.token&&map.has(i.token.req)?{...i.token,req:map.get(i.token.req)}:null}:{...newReq(),...i,id:map.get(i.id),parent:map.get(i.parent)||null});
    for(const e of d.envs||[])envs.push({...e,id:uid()});
  }else if(d._type==='export'&&Array.isArray(d.resources)){
    const map=new Map();
    for(const r of d.resources)if(['workspace','request_group','request'].includes(r._type))map.set(r._id,uid());
    const base=d.resources.filter(r=>r._type==='environment'&&!String(r.parentId).startsWith('env_'));
    for(const r of [...d.resources].sort((a,b)=>(a.metaSortKey||0)-(b.metaSortKey||0))){
      const id=map.get(r._id),parent=map.get(r.parentId)||null;
      if(r._type==='workspace'||r._type==='request_group')items.push({id,type:'dir',parent,name:r.name||'Pasta',open:r._type==='workspace'});
      if(r._type==='request'){
        const a=r.authentication||{},on=!a.disabled;
        const auth=on&&a.type==='bearer'?{type:'bearer',token:a.token||'',prefix:a.prefix||''}:on&&a.type==='basic'?{type:'basic',user:a.username||'',pass:a.password||''}:on&&a.type==='apikey'?{type:'apikey',key:a.key||'',value:a.value||'',in:a.addTo==='queryParams'?'query':'header'}:{type:a.type==='none'||a.disabled?'none':'inherit'};
        items.push(newReq({id,parent,name:r.name||r.url,method:METHODS.includes(r.method)?r.method:'GET',url:r.url||'',params:pairs(r.parameters),headers:pairs(r.headers),auth,body:bodyFrom(r.body?.mimeType,r.body?.text,r.body?.params)}));
      }
      if(r._type==='environment'){
        const parentEnv=base.find(b=>b._id===r.parentId),vars=new Map([...flat(parentEnv?.data),...flat(r.data)].map(v=>[v.k,v]));
        if(vars.size)envs.push({id:uid(),name:r.name||'Ambiente',vars:[...vars.values()]});
      }
    }
  }else if(d.info&&Array.isArray(d.item)){
    const root=uid();items.push({id:root,type:'dir',parent:null,name:d.info.name||'Postman',open:true});
    const pa=(a,k)=>{const l=a[a.type];return Array.isArray(l)?l.find(x=>x.key===k)?.value||'':l?.[k]||''};
    const auth=a=>!a?null:a.type==='bearer'?{type:'bearer',token:pa(a,'token')}:a.type==='basic'?{type:'basic',user:pa(a,'username'),pass:pa(a,'password')}:a.type==='apikey'?{type:'apikey',key:pa(a,'key'),value:pa(a,'value'),in:pa(a,'in')==='query'?'query':'header'}:{type:'none'};
    const walk=(list,parent,inh)=>{for(const i of list){const id=uid();
      if(i.item){items.push({id,type:'dir',parent,name:i.name||'Pasta',open:false});walk(i.item,id,auth(i.auth)||inh);continue}
      const q=typeof i.request==='string'?{url:i.request}:i.request||{},b=q.body||{},lang=b.options?.raw?.language;
      const body=b.mode==='raw'?bodyFrom(lang==='xml'?'xml':lang==='json'||/^\s*[{[]/.test(b.raw||'')?'json':'text',b.raw):b.mode==='urlencoded'?bodyFrom('urlencoded','',b.urlencoded):b.mode==='formdata'?bodyFrom('multipart','',b.formdata):b.mode==='graphql'?bodyFrom('graphql',JSON.stringify(b.graphql)):bodyFrom();
      items.push(newReq({id,parent,name:i.name||'Requisição',method:METHODS.includes(q.method)?q.method:'GET',url:(typeof q.url==='string'?q.url:q.url?.raw)||'',headers:pairs(q.header),auth:{...(auth(q.auth)||inh)},body}));
    }};
    walk(d.item,root,auth(d.auth)||{type:'inherit'});
    if(d.variable?.length)envs.push({id:uid(),name:d.info.name||'Postman',vars:pairs(d.variable)});
  }else throw new Error('Não reconheci esse JSON. Aceito OpenAPI, Fulvo, Insomnia ou Postman v2.');
  S.items.push(...items);S.envs.push(...envs);
  if(envs.length)S.env=envs[0].id;
  const reqs=items.filter(i=>i.type==='req');return{n:reqs.length,id:reqs[0]?.id,tip};
}
function imported(x){closeDlg();renderEnv();open(x.id||S.active);toast((x.n===0?'Ambiente importado.':x.n===1?'1 requisição importada.':x.n+' requisições importadas.')+(x.tip||''))}
const LINK=/^(https?:\/\/\S+|(localhost|[\w-]+(\.[\w-]+)+)(:\d+)?(\/\S*)?)$/i;
// Busca o OpenAPI por link. Se vier a página do Swagger, procura o documento nos endereços de costume.
async function fetchSpec(link){
  const get=async url=>{const o=await transmit(uid(),{method:'GET',url,headers:[['Accept','application/json, application/yaml, text/html;q=0.8, */*;q=0.5']],body:null});return{...o,url:o.hops?.at(-1)?.url||url}};
  const looks=o=>!o.error&&o.status<300&&/["']?(openapi|swagger)["']?\s*:\s*["']?\d/.test(o.text.slice(0,20000))&&!/^\s*</.test(o.text);
  const first=await get(/^https?:/i.test(link)?link:'http://'+link);
  if(first.error)throw new Error('Não consegui abrir o link: '+first.error);
  if(first.status>=300)throw new Error(`O link respondeu ${first.status}.`);
  if(looks(first))return first;
  if(/^\s*</.test(first.text))for(const u of specCandidates(first.url,first.text)){const o=await get(u);if(looks(o))return o}
  throw new Error('Não achei um OpenAPI nesse link. Tente o endereço do arquivo, como /openapi.json ou /v3/api-docs.');
}
function unlockDlg(text){
  const p=passInput('Senha'),err=h('p',{class:'s5',style:'margin:0',hidden:true});let busy=false;
  const go=async()=>{
    if(busy)return;busy=true;err.hidden=true;
    try{const x=importText(await call('open_export',{password:p.value.normalize('NFC'),text}));imported(x)}
    catch(e){err.textContent=String(e.message||e);err.hidden=false;p.select()}
    finally{busy=false}
  };
  onEnter(p,go);
  modal('Abrir exportação',h('p',{class:'note'},'Este arquivo está criptografado. Digite a senha usada na exportação.'),p,err,
    h('div',{class:'line'},h('button',{class:'btn hot',onclick:go},'Importar'),h('button',{class:'btn grow',onclick:closeDlg},'Cancelar')));
  p.focus();
}
function importDlg(){
  const ta=h('textarea',{placeholder:'http://localhost:3000/docs, curl https://... ou o conteúdo do arquivo','aria-label':'Conteúdo para importar'}),err=h('p',{class:'s5',style:'margin:0',hidden:true});
  const fail=e=>{err.textContent=e.message||String(e);err.hidden=false};let busy=false;
  const go=async t=>{
    if(busy)return;err.hidden=true;let source='';
    if(LINK.test(t.trim())){
      busy=true;go_.textContent='Buscando...';
      try{const o=await fetchSpec(t.trim());t=o.text;source=o.url}catch(e){return fail(e)}finally{busy=false;go_.textContent='Importar'}
      if(!ta.isConnected||!$('#dlg').open)return;
    }
    if(SEALED.test(t))return unlockDlg(t);try{const x=importText(t,source);imported(x)}catch(e){fail(e)}};
  const go_=h('button',{class:'btn hot',onclick:()=>go(ta.value)},'Importar');
  const f=h('input',{type:'file',accept:'.fulvo,.json,.txt,.yaml,.yml',hidden:true,onchange:async()=>{if(f.files[0])go(await f.files[0].text())}});
  modal('Importar',h('p',{class:'note'},'Cole o link do Swagger, um cURL ou o conteúdo de um arquivo. Aceito OpenAPI (JSON ou YAML), Insomnia (YAML ou JSON), Postman (v2) e Fulvo.'),ta,err,f,
    h('div',{class:'line'},go_,h('button',{class:'btn',onclick:()=>f.click()},'Escolher arquivo'),h('button',{class:'btn grow',onclick:closeDlg},'Cancelar')));
  ta.focus();
}

/* ---------- ambientes e opções ---------- */
function renderEnv(){
  const s=$('#env');s.replaceChildren(h('option',{value:''},'Sem ambiente'),...S.envs.map(e=>h('option',{value:e.id},e.name)));s.value=S.env||'';if(s.selectedIndex<0)s.value='';
}
function envDlg(id=S.env||S.envs[0]?.id){
  const e=S.envs.find(x=>x.id===id),again=()=>{renderEnv();preview()};
  modal('Ambientes',h('p',{class:'note'},'Use as variáveis em qualquer campo com {{nome}}.'),
    h('div',{class:'line'},S.envs.length?sel(id,S.envs.map(x=>[x.id,x.name]),envDlg,'Ambiente para editar'):null,
      h('button',{class:'btn',onclick:()=>{const n={id:uid(),name:'Novo ambiente',vars:[]};S.envs.push(n);S.env=n.id;save();again();envDlg(n.id)}},'Novo ambiente'),
      e&&h('button',{class:'btn grow',onclick:()=>{S.envs=S.envs.filter(x=>x!==e);if(S.env===e.id)S.env=S.envs[0]?.id||null;save();again();envDlg()}},'Excluir este')),
    e&&h('label',{class:'field'},'Nome',h('input',{value:e.name,oninput:v=>{e.name=v.target.value;save();renderEnv()}})),
    e&&kv(e.vars,{onchange:preview,kp:'variável'}),
    h('div',{class:'line'},h('button',{class:'btn hot',onclick:closeDlg},'Pronto')));
}
function optDlg(){
  const o=S.opt,chk=(k,t)=>h('label',{class:'line'},h('input',{type:'checkbox',checked:o[k],onchange:e=>{o[k]=e.target.checked;save()}}),t);
  modal('Opções',themeField(),h('label',{class:'field'},'Limite (s)',h('input',{type:'number',min:0,max:3600,value:o.timeout,oninput:e=>{o.timeout=Math.min(3600,Math.max(0,Number(e.target.value)||0));save()}})),
    h('p',{class:'note'},'Zero desliga o limite de tempo.'),chk('follow','Seguir redirecionamentos'),chk('tls','Validar TLS (desligue para certificado autoassinado)'),
    h('label',{class:'line'},h('input',{type:'checkbox',checked:o.keepRes!==false,onchange:e=>{o.keepRes=e.target.checked;if(!o.keepRes){past.clear();ui.past=null;savePast();renderRes()}save()}}),'Guardar as respostas no histórico'),
    h('p',{class:'note',style:'overflow-wrap:anywhere'},(sealed?'Tudo fica neste arquivo, criptografado. A chave está no chaveiro do sistema: ':'Tudo fica neste arquivo, sem criptografia, porque o chaveiro do sistema não respondeu: ')+dataFile),
    h('div',{class:'line'},h('button',{class:'btn hot',onclick:closeDlg},'Pronto'),h('button',{class:'btn grow',onclick:async()=>{await call('clear_cookies');toast('Cookies apagados')}},'Limpar cookies'))).className='side';
}

/* ---------- temas ----------
   Cada tema define dez cores; linhas, textos secundários e contrastes saem delas. */
const COLORS=[['bg','Fundo'],['deck','Painéis'],['ink','Texto'],['hot','Destaque'],['ice','Campos do JSON'],['ok','Textos e sucesso'],['warn','Números e avisos'],['violet','true, false e null'],['bad','Erros']];
const theme=(name,about,c,extra)=>{const v=c.split(' ');return{name,about,c:Object.fromEntries(COLORS.map(([k],i)=>[k,'#'+v[i]])),extra}};
const THEMES={
  fulvo:theme('Fulvo','O original','0a1016 0f1820 dce8ef ff7142 8fd3e8 7fd6a4 f0c05a b9a5f5 ff6b7d',{raise:'#15212b',line:'#22323f',line2:'#35495a',dim:'#8ba1b1',faint:'#728ba2'}),
  abissal:theme('Abissal','Brilho do fundo do mar','021316 05201f d3f5ea 2effc3 6fd0ff b6f27c ffd479 e2a1ff ff7a8a'),
  ultravioleta:theme('Ultravioleta','Luz negra e ácido','130a2e 1c1040 ece6ff dcff3c 7fe0ff 8dffb0 ffb454 ff9af0 ff7590'),
  marte:theme('Marte','Poeira e ciano','2a110d 391a14 ffe6d8 5cecf5 ffb48a c9e27a ffd76a f0b0e0 ff8f8a'),
  reentrada:theme('Reentrada','Plasma de cápsula','100c14 1b131f f6e9ee ff3f7f ffa56b 7fe3d4 ffe07a c3a6ff ff8468'),
  visor:theme('Visor','Viseira de piloto','0b110a 131c11 dcf2cf a4ff4f 6fe6b8 e4f07c ffc24d a9c8ff ff8066'),
  hangar:theme('Hangar','Metal claro e luz de solda','dde3e8 edf1f4 16202b 3a2bff 0b5c86 0b6442 8a4500 7a1fa8 b3123a'),
  salar:theme('Salar','Deserto de sal','f3e7ea fcf5f5 2c1a2e d0125f 1f5a94 17664e 8d4a08 6d33b8 b01c1c'),
};
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const mix=(a,b,t)=>{const x=rgb(a),y=rgb(b);return'#'+x.map((v,i)=>Math.round(v+(y[i]-v)*t).toString(16).padStart(2,'0')).join('')};
const lum=h=>{const[r,g,b]=rgb(h).map(v=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b};
const contrast=(a,b)=>{const x=lum(a),y=lum(b);return(Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
function palette(t){
  const c=t.c,black=mix('#000000',c.hot,.1),dark=lum(c.bg)<lum(c.ink);
  return{...c,raise:mix(c.deck,c.ink,.07),line:mix(c.deck,c.ink,.14),line2:mix(c.deck,c.ink,.28),dim:mix(c.bg,c.ink,dark?.68:.76),faint:mix(c.bg,c.ink,dark?.62:.68),...t.extra,
    hotink:contrast(black,c.hot)>=contrast('#ffffff',c.hot)?black:'#ffffff',hothi:mix(c.hot,dark?'#ffffff':'#000000',.16),shade:mix(c.bg,'#000000',dark?.5:.75)+(dark?'c9':'99'),dark};
}
const theTheme=()=>S.theme==='meu'&&S.custom?{name:'Meu tema',about:'Feito por você',c:S.custom}:THEMES[S.theme]||THEMES.fulvo;
function paintTheme(p){
  const r=document.documentElement.style;
  for(const[k,v]of Object.entries(p))if(k!=='dark')r.setProperty('--'+k,v);
  r.colorScheme=p.dark?'dark':'light';
  r.setProperty('--arrow',`url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='10' height='6'><path d='M1 1l4 4 4-4' fill='none' stroke='${p.dim}' stroke-width='1.6'/></svg>`)}")`);
}
function applyTheme(){
  const p=palette(theTheme());paintTheme(p);
  // Cópia para a próxima abertura já nascer na cor certa, antes de ler os dados.
  try{localStorage.setItem('tema',JSON.stringify(p))}catch{}
}
try{const p=JSON.parse(localStorage.getItem('tema'));if(p)paintTheme(p)}catch{}
// Campo de Opções: a lista de temas e, em "Meu tema", as cores para ajustar.
function themeField(){
  const box=h('div',{class:'stack'}),warn=h('p',{style:'margin:0;padding:8px 10px;background:#ffe08a;color:#201600',role:'status',hidden:true});
  const check=()=>{const c=S.custom,low=COLORS.slice(2).filter(([k])=>contrast(c[k],c.deck)<(k==='ink'?4.5:3)).map(x=>x[1]);warn.hidden=!low.length;warn.textContent='Difícil de ler sobre os painéis: '+low.join(', ')+'.'};
  const on=S.theme==='meu'&&S.custom?'meu':THEMES[S.theme]?S.theme:'fulvo';
  const list=sel(on,[...Object.entries(THEMES).map(([id,t])=>[id,`${t.name}: ${t.about.toLowerCase()}`]),['meu','Meu tema: escolher as cores']],id=>{
    // O tema próprio começa com as cores do que estava em uso.
    if(id==='meu')S.custom??={...theTheme().c};
    S.theme=id;applyTheme();save();draw();
  },'Tema');
  const draw=()=>{
    box.replaceChildren(h('label',{class:'field'},'Tema',list));
    if(S.theme!=='meu')return;
    box.append(h('div',{class:'picks'},COLORS.map(([k,l])=>h('label',{},l,h('input',{type:'color',value:S.custom[k],oninput:e=>{S.custom[k]=e.target.value;applyTheme();save();check()}})))),warn);check();
  };
  draw();return box;
}

/* ---------- divisórias ---------- */
const LAYOUT={side:264,split:.5},MIN={side:180,pane:270};
const clamp=(v,a,b)=>Math.max(a,Math.min(Math.max(a,b),v));
// O valor salvo é o que a pessoa escolheu; o aplicado cabe na janela atual.
function fit(){
  const W=$('main').clientWidth,l={...LAYOUT,...S?.layout},side=clamp(l.side,MIN.side,W-2*MIN.pane),rest=W-side;
  return{W,side,rest,split:clamp(l.split,MIN.pane/rest,1-MIN.pane/rest)};
}
function applyLayout(){
  const f=fit(),m=$('main');m.style.setProperty('--side',f.side+'px');m.style.setProperty('--split',f.split);
  $('#spSide').setAttribute('aria-valuenow',Math.round(f.side));$('#spRes').setAttribute('aria-valuenow',Math.round(f.split*100));
}
function setLayout(o){S.layout={...LAYOUT,...S.layout,...o};const f=fit();S.layout={side:'side'in o?f.side:S.layout.side,split:'split'in o?f.split:S.layout.split};applyLayout();save()}
for(const[id,key]of[['#spSide','side'],['#spRes','split']]){
  const e=$(id),to=px=>{const f=fit();setLayout(key==='side'?{side:px}:{split:(px-f.side)/f.rest})},pos=()=>{const f=fit();return key==='side'?f.side:f.side+f.rest*f.split};
  let off=null;
  const end=()=>{off=null;e.classList.remove('on');document.body.classList.remove('dragging')};
  e.addEventListener('pointerdown',ev=>{if(ev.button||!S)return;ev.preventDefault();e.setPointerCapture(ev.pointerId);off=ev.clientX-pos();e.classList.add('on');document.body.classList.add('dragging')});
  e.addEventListener('pointermove',ev=>{if(off!==null)to(ev.clientX-off)});
  e.addEventListener('lostpointercapture',end);e.addEventListener('pointerup',end);e.addEventListener('pointercancel',end);
  e.addEventListener('dblclick',()=>setLayout({[key]:LAYOUT[key]}));
  e.addEventListener('keydown',ev=>{const d={ArrowLeft:-20,ArrowRight:20}[ev.key];if(d&&S){ev.preventDefault();to(pos()+d)}});
}
addEventListener('resize',()=>S&&applyLayout());

/* ---------- início ---------- */
$('#env').onchange=e=>{S.env=e.target.value||null;save();preview()};
$('#bEnv').onclick=()=>envDlg();$('#bImp').onclick=importDlg;$('#bOpt').onclick=optDlg;
$('#bExp').onclick=()=>exportDlg();
$('#bReq').onclick=()=>create();$('#bDir').onclick=()=>createDir();$('#filter').oninput=renderTree;
$('#tree').ondragover=e=>e.preventDefault();$('#tree').ondrop=e=>{e.preventDefault();move(e.dataTransfer.getData('text/plain'),null)};
addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!$('#dlg').open){e.preventDefault();send()}
  if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&e.key.toLowerCase()==='f'&&!$('#dlg').open){
    e.preventDefault();if(ui.rtab!=='body'){ui.rtab='body';renderRes()}
    const f=$('#find');if(f){f.focus();f.select()}
  }
  if(e.altKey&&e.code==='KeyN'&&!$('#dlg').open){e.preventDefault();create()}
  if(e.key==='Escape')$('.menu')?.remove();
});
async function start(){
  const slow=setTimeout(()=>toast('Esperando o chaveiro do sistema. Se ele pedir a senha, pode digitar.'),1200);
  try{
    const d=await call('load_data');
    dataFile=d.file;sealed=d.sealed;S=d.text?JSON.parse(d.text):seed();if(!d.text||upgrade(S))save();
    applyTheme();applyLayout();renderEnv();renderTree();renderReq();renderRes();
    try{const t=await call('load_history');if(t)for(const[k,v]of Object.entries(JSON.parse(t)))if(!past.has(k)&&S.history.some(q=>q.id===k))past.set(k,v)}catch(e){toast('Não consegui abrir as respostas do histórico: '+(e.message||e))}
    if(!sealed)toast('Seus dados estão sem criptografia: o chaveiro do sistema não respondeu. Detalhe: '+d.why);
  }catch(e){document.querySelector('main').replaceChildren(h('div',{class:'idle',style:'grid-column:1/-1'},h('strong',{},'Não consegui abrir seus dados'),h('span',{},String(e.message||e)),h('button',{class:'btn hot',onclick:()=>location.reload()},'Tentar de novo')))}
  finally{clearTimeout(slow)}
}
start();
