'use strict';
/* Testes de uma resposta. Cada um é { id, kind, path, value }:
   status (200, 2xx ou uma lista), exists (campo existe), equals (campo igual a) e time (tempo máximo em ms). */
const parsePath=t=>String(t).trim().replace(/^\$\.?/,'').replace(/\[(\d+)\]/g,'.$1').split('.').filter(k=>k!=='');
function lookup(json,path){
  let o=json;
  for(const k of path){if(o==null||typeof o!=='object'||!Object.hasOwn(o,k))return{found:false};o=o[k]}
  return{found:path.length>0,value:o};
}
const plain=v=>typeof v==='string'?v:JSON.stringify(v);
const cut=s=>{s=String(s);return s.length>80?s.slice(0,80)+'…':s};
// `json` é a resposta já lida, ou undefined se ela não for JSON. `sub` troca {{variáveis}} pelo valor.
function evaluate(checks,out,json,sub=x=>x){
  if(out.error)return[{ok:false,text:out.error}];
  // Sem nenhum teste definido, o mínimo é a resposta ser de sucesso.
  const list=checks?.length?checks:[{kind:'status',value:'2xx'}];
  return list.map(c=>{
    const want=String(sub(c.value??'')).trim(),r=(ok,good,bad)=>({id:c.id,ok,text:ok?good:bad});
    if(c.kind==='status'){
      const w=want.toLowerCase().split(/[\s,]+/).filter(Boolean);
      if(!w.length||!w.every(x=>/^[1-5](\d\d|xx)$/.test(x)))return r(false,'',`Status esperado inválido: "${want}". Use 200 ou 2xx`);
      return r(w.some(x=>x.endsWith('xx')?x[0]===String(out.status)[0]:x===String(out.status)),`Status ${out.status}`,`Esperava status ${w.join(' ou ')}, veio ${out.status}`);
    }
    if(c.kind==='time'){
      const n=Number(want);if(!(n>0))return r(false,'','Tempo máximo inválido');
      return r(out.total<=n,`Respondeu em até ${n} ms`,`Esperava até ${n} ms, levou ${Math.round(out.total)} ms`);
    }
    const path=c.path||[],name=path.join('.');
    if(!path.length)return r(false,'','Falta dizer qual campo testar');
    if(json===undefined)return r(false,'',`Não achei "${name}": a resposta não é um JSON`);
    const f=lookup(json,path);
    if(!f.found)return r(false,'',`A resposta veio sem o campo "${name}"`);
    if(c.kind==='exists')return r(true,`Tem o campo "${name}"`);
    const got=plain(f.value);
    return r(got===want,`"${name}" é ${cut(want)||'vazio'}`,`Esperava "${name}" igual a ${cut(want)||'vazio'}, veio ${cut(got)||'vazio'}`);
  });
}
if(typeof module!=='undefined')module.exports={evaluate,parsePath,lookup};
