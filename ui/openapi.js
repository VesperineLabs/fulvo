'use strict';
/* Converte OpenAPI 3.x e Swagger 2.0 em pastas, requisições e ambientes do Fulvo.
   Não toca na tela nem na rede: recebe o documento já lido e os ajudantes { uid, newReq }. */
function fromOpenApi(doc,{uid,newReq},source=''){
  const v2=!!doc.swagger,isObj=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
  const pair=(k,v='',on=true,extra={})=>({id:uid(),k:String(k),v:asText(v),on,...extra});
  const asText=v=>v==null?'':typeof v==='object'?JSON.stringify(v):String(v);
  const varName=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^\w.-]+/g,'_').replace(/^_+|_+$/g,'')||'valor';

  // Só referências dentro do próprio documento; as externas viram objeto vazio.
  function deref(x){
    for(let i=0;i<20&&isObj(x)&&typeof x.$ref==='string';i++){
      if(!x.$ref.startsWith('#/'))return{};
      let p;try{p=decodeURIComponent(x.$ref.slice(2))}catch{p=x.$ref.slice(2)}
      x=p.split('/').reduce((o,k)=>o==null?undefined:o[k.replace(/~1/g,'/').replace(/~0/g,'~')],doc);
    }
    return isObj(x)?x:{};
  }

  /* ---- corpo de exemplo a partir do schema ---- */
  const FORMATS={'date-time':'2026-01-01T12:00:00Z',date:'2026-01-01',time:'12:00:00',email:'pessoa@exemplo.com',uuid:'00000000-0000-4000-8000-000000000000',uri:'https://exemplo.com',url:'https://exemplo.com',ipv4:'127.0.0.1',ipv6:'::1',hostname:'exemplo.com'};
  let budget=0;
  // `stack` guarda os schemas abertos: um schema que contém a si mesmo para na segunda volta.
  function sample(raw,stack=[]){
    const s=deref(raw);
    if(stack.includes(s)||stack.length>12||--budget<0)return undefined;
    const st=[...stack,s];
    if(s.example!==undefined)return s.example;
    if(Array.isArray(s.examples)&&s.examples.length)return s.examples[0];
    if(s.default!==undefined)return s.default;
    if(s.const!==undefined)return s.const;
    if(Array.isArray(s.enum)&&s.enum.length)return s.enum.find(x=>x!==null)??null;
    const alt=s.oneOf||s.anyOf;
    if(Array.isArray(s.allOf)||(Array.isArray(alt)&&s.properties)){
      const parts=[...(s.allOf||[]),...(alt?.length?[alt[0]]:[]),...(s.properties?[{type:'object',properties:s.properties}]:[])].map(x=>sample(x,st)).filter(x=>x!==undefined);
      return parts.length&&parts.every(isObj)?Object.assign({},...parts):parts[0];
    }
    if(Array.isArray(alt)&&alt.length)return sample(alt.find(x=>deref(x).type!=='null')||alt[0],st);
    const type=Array.isArray(s.type)?s.type.find(t=>t!=='null'):s.type;
    if(type==='object'||(!type&&s.properties)){
      const o={};
      for(const[k,p]of Object.entries(s.properties||{})){if(deref(p).readOnly)continue;const v=sample(p,st);if(v!==undefined)o[k]=v}
      return o;
    }
    if(type==='array'||(!type&&s.items)){const v=s.items?sample(s.items,st):undefined;return v===undefined?[]:[v]}
    if(type==='integer'||type==='number')return typeof s.minimum==='number'?s.minimum:0;
    if(type==='boolean')return false;
    if(type==='string')return FORMATS[s.format]||'';
    return type==='null'?null:undefined;
  }
  const make=s=>{budget=2000;return sample(s)};
  const firstExample=e=>{const x=Object.values(isObj(e)?e:{})[0];return x===undefined?undefined:deref(x).value};
  const paramValue=p=>{
    const media=deref(Object.values(p.content||{})[0]);
    const v=p.example??firstExample(p.examples)??p.default??p['x-example']??p.enum?.[0]??make(p.schema||media.schema||{type:p.type,format:p.format,items:p.items});
    // Lista em query ou header: valores separados por vírgula.
    return Array.isArray(v)?v.map(asText).join(','):v;
  };
  const isFile=s=>{s=deref(s);return s.type==='file'||s.format==='binary'||(s.contentMediaType==='application/octet-stream')||(s.type==='array'&&!!s.items&&isFile(s.items))};

  const formPairs=schema=>{
    const s=deref(schema),ex=isObj(make(s))?make(s):{},props={};
    const collect=(x,d=0)=>{x=deref(x);if(d>8)return;(x.allOf||[]).forEach(y=>collect(y,d+1));Object.assign(props,x.properties)};collect(s);
    return Object.keys({...props,...ex}).filter(k=>!deref(props[k]).readOnly).map(k=>isFile(props[k])?pair(k,'',true,{file:true}):pair(k,ex[k]));
  };
  function bodyOf(op,params){
    const b={type:'none',text:'',form:[],vars:''};let content;
    if(v2){
      const consumes=op.consumes||doc.consumes||[],form=params.filter(p=>p.in==='formData'),inBody=params.find(p=>p.in==='body');
      if(form.length){
        b.type=form.some(p=>p.type==='file')||consumes.some(c=>c.includes('multipart'))?'multipart':'urlencoded';
        b.form=form.map(p=>pair(p.name,p.type==='file'?'':paramValue(p),true,p.type==='file'?{file:true}:{}));return b;
      }
      if(!inBody)return b;
      content={[consumes.find(c=>/json/i.test(c))||consumes[0]||'application/json']:{schema:inBody.schema}};
    }else content=deref(op.requestBody).content;
    const types=Object.keys(content||{}),pick=re=>types.find(t=>re.test(t));
    const mime=pick(/json/i)||pick(/^\*\/\*|^application\/\*/)||pick(/urlencoded/i)||pick(/multipart/i)||pick(/xml/i)||pick(/^text\//i)||types[0];
    if(!mime)return b;
    const m=deref(content[mime]),ex=m.example??firstExample(m.examples);
    if(/urlencoded|multipart/i.test(mime)){
      b.type=/multipart/i.test(mime)?'multipart':'urlencoded';b.form=formPairs(m.schema);
      if(isObj(ex))for(const p of b.form)if(!p.file&&ex[p.k]!==undefined)p.v=asText(ex[p.k]);
      return b;
    }
    if(/xml/i.test(mime)){b.type='xml';b.text=typeof ex==='string'?ex:'';return b}
    if(/^text\//i.test(mime)){b.type='text';b.text=asText(ex??make(m.schema));return b}
    if(!/json|\*/i.test(mime))return b;
    b.type='json';const v=ex!==undefined?ex:make(m.schema);
    // Exemplo que já vem como texto JSON não ganha aspas de novo.
    b.text=typeof v==='string'&&/^\s*[{[]/.test(v)?v:JSON.stringify(v===undefined?{}:v,null,2);
    return b;
  }

  /* ---- autenticação ---- */
  const schemes=(v2?doc.securityDefinitions:doc.components?.securitySchemes)||{};
  // Bearer e OAuth ficam em "Herdar": assim o token automático da pasta vale para todas.
  function applyAuth(r,security){
    if(Array.isArray(security)&&!security.length){r.auth={type:'none'};return}
    const need=(security||[]).find(x=>isObj(x)&&Object.keys(x).length);
    for(const name of Object.keys(need||{})){
      const s=deref(schemes[name]),basic=s.type==='basic'||(s.type==='http'&&/^basic$/i.test(s.scheme));
      if(basic)r.auth={type:'basic',user:'{{usuario}}',pass:'{{senha}}'};
      if(s.type==='apiKey'&&s.name){
        const value=`{{${varName(name)}}}`;
        if(s.in==='cookie')r.headers.push(pair('Cookie',s.name+'='+value));
        else if(/^authorization$/i.test(s.name))continue; // é um bearer descrito como chave
        else if(r.auth.type==='inherit'&&Object.keys(need).length===1)r.auth={type:'apikey',key:s.name,value,in:s.in==='query'?'query':'header'};
        else(s.in==='query'?r.params:r.headers).push(pair(s.name,value));
      }
    }
  }

  /* ---- endereços ---- */
  const absolute=u=>{u=String(u||'');if(/^[a-z][a-z\d+.-]*:\/\//i.test(u))return u.replace(/\/+$/,'');try{return new URL(u||'/',source||'x').href.replace(/\/+$/,'')}catch{return null}};
  const serverUrl=s=>absolute(String(s.url||'').replace(/\{([^}]+)\}/g,(all,k)=>s.variables?.[k]?.default??all));
  let bases;
  if(v2){
    const o=source?new URL(source):null,host=doc.host||o?.host,base=String(doc.basePath||'').replace(/^(?=[^/])/,'/');
    bases=host?(doc.schemes?.length?doc.schemes.filter(x=>/^https?$/.test(x)):[o?.protocol.slice(0,-1)||'http']).map(x=>({name:x,url:(x+'://'+host+base).replace(/\/+$/,'')})):[];
  }else bases=(doc.servers?.length?doc.servers:[{url:'/'}]).map(s=>({name:s.description||'',url:serverUrl(s)})).filter(s=>s.url);
  const guessed=!bases.length;
  if(guessed)bases=[{name:'',url:'http://localhost'+(v2?String(doc.basePath||''):String(doc.servers?.[0]?.url||'')).replace(/^(?=[^/])/,'/').replace(/\/+$/,'')}];

  /* ---- rotas ---- */
  const title=String(doc.info?.title||'API importada'),root={id:uid(),type:'dir',parent:null,name:title,open:true};
  const dirs=new Map(),reqs=[],known=new Map();
  const dirFor=t=>{if(!dirs.has(t))dirs.set(t,{id:uid(),type:'dir',parent:root.id,name:t,open:false});return dirs.get(t)};
  const paths=isObj(doc.paths)?doc.paths:{},used=new Set();
  for(const p of Object.values(paths))for(const o of Object.values(deref(p)))if(isObj(o)&&o.tags?.[0])used.add(String(o.tags[0]));
  for(const t of Array.isArray(doc.tags)?doc.tags:[])if(used.has(String(t?.name)))dirFor(String(t.name));
  for(const[path,rawItem]of Object.entries(paths)){
    const item=deref(rawItem);
    for(const method of['get','post','put','patch','delete','head','options']){
      const op=item[method];if(!isObj(op))continue;
      const all=new Map();
      for(const p of[...(item.parameters||[]),...(op.parameters||[])].map(deref))if(p.name)all.set(p.in+'|'+p.name,p);
      const params=[...all.values()],own=op.servers?.[0]||item.servers?.[0],base=own&&serverUrl(own);
      // /pedidos/{id} vira {{pedidos_id}}: só "id" se misturaria entre rotas diferentes.
      const url=(base||'{{base_url}}')+path.replace(/([^/{}]*)\/\{([^}]+)\}|\{([^}]+)\}/g,(all,prev,a,b)=>{
        const raw=a||b,name=varName(/^_?id$/i.test(raw)&&prev?prev+'_id':raw);
        const p=all_(params,raw),v=p&&(p.example??firstExample(p.examples)??deref(p.schema).example??p['x-example']);
        if(v!=null&&!known.has(name))known.set(name,asText(v));
        return(a?prev+'/':'')+`{{${name}}}`;
      });
      const r=newReq({parent:op.tags?.[0]?dirFor(String(op.tags[0])).id:root.id,name:String(op.summary||op.operationId||method.toUpperCase()+' '+path).trim()+(op.deprecated?' (obsoleta)':''),method:method.toUpperCase(),url,
        params:params.filter(p=>p.in==='query').map(p=>pair(p.name,paramValue(p),!!p.required)),
        headers:params.filter(p=>p.in==='header'&&!/^(accept|content-type|authorization)$/i.test(p.name)).map(p=>pair(p.name,paramValue(p),!!p.required)),
        body:bodyOf(op,params)});
      const ck=params.filter(p=>p.in==='cookie'&&p.required);if(ck.length)r.headers.push(pair('Cookie',ck.map(p=>p.name+'='+asText(paramValue(p))).join('; ')));
      applyAuth(r,op.security??doc.security);
      reqs.push(r);
    }
  }
  function all_(params,name){return params.find(p=>p.in==='path'&&p.name===name)}
  if(!reqs.length)throw new Error('Esse OpenAPI não tem nenhuma rota.');
  // Variáveis sem valor conhecido entram marcadas, para só faltar preencher em Ambientes. As de autenticação vêm primeiro.
  const auth=new Set(),route=new Set(),names=(set,...l)=>{for(const x of l)for(const m of String(x??'').matchAll(/\{\{([\w.-]+)\}\}/g))if(m[1]!=='base_url'&&!known.has(m[1]))set.add(m[1])};
  for(const r of reqs){names(auth,r.auth.user,r.auth.pass,r.auth.value,...r.headers.map(p=>p.v),...r.params.map(p=>p.v));names(route,r.url)}
  const blank=[...new Set([...auth,...(route.size<=40?route:[])])];
  const envs=bases.map((b,i)=>({id:uid(),name:bases.length>1?`${title} - ${b.name||i+1}`:title,vars:[pair('base_url',b.url),...blank.map(k=>pair(k,'',true,{need:true})),...[...known].map(([k,v])=>pair(k,v))]}));
  return{items:[root,...dirs.values(),...reqs],envs,guessed,blank:auth.size?[...auth]:[]};
}
const isOpenApi=d=>!!d&&typeof d==='object'&&(typeof d.openapi==='string'||d.swagger!=null)&&!Array.isArray(d);
// Endereços onde as ferramentas comuns publicam o documento, a partir da página do Swagger.
function specCandidates(page,html){
  const out=[],add=u=>{try{const x=new URL(u,page);if(x.origin===new URL(page).origin&&!out.includes(x.href)&&x.href!==page)out.push(x.href)}catch{}};
  for(const m of html.matchAll(/(?:\burl["']?\s*:\s*|spec-url=|data-url=)["']([^"']+)["']/g))add(m[1]);
  const p=new URL(page).pathname.replace(/\/(index\.html)?$/,'');
  if(p)add(p+'-json');
  for(const u of['/openapi.json','/swagger.json','/v3/api-docs','/swagger/v1/swagger.json','/api-json'])add(u);
  return out.slice(0,8);
}
if(typeof module!=='undefined')module.exports={fromOpenApi,isOpenApi,specCandidates};
