// Meu Ponto: native Supabase Auth + private server-side records.
// No employee coordinates are retained; only accuracy/distance and server time for a punch.
const URL=Deno.env.get('SUPABASE_URL');
const SERVICE=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
const PUBLIC=Deno.env.get('SUPABASE_ANON_KEY');
const SETUP_HASH=Deno.env.get('MEU_PONTO_SETUP_HASH');
const ORIGIN='https://losskill.github.io';
const cors={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS','Vary':'Origin','Cache-Control':'no-store'};
const response=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,'Content-Type':'application/json; charset=utf-8'}});
class HttpError extends Error {constructor(message,status=400){super(message);this.status=status}}
const deny=()=>{throw new HttpError('Acesso não autorizado.',403)};
const assert=(v,msg='Dados inválidos.')=>{if(!v)throw new HttpError(msg)};
const codeOk=s=>typeof s==='string'&&/^[A-Z0-9][A-Z0-9_-]{0,31}$/.test(s);
const email=code=>code.toLowerCase()+'@meu-ponto.torresstudio3d.app';
const passOk=(s,min=8)=>typeof s==='string'&&s.length>=min&&new TextEncoder().encode(s).length<=72&&s.trim().length>=min;
const dkey=(d=new Date())=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const dateOk=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&!isNaN(Date.parse(s))&&new Date(s+'T12:00:00Z').toISOString().slice(0,10)===s;
const tm=s=>typeof s==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const toM=s=>{const [h,m]=s.split(':').map(Number);return h*60+m};
const finite=Number.isFinite, obj=x=>x&&typeof x==='object'&&!Array.isArray(x);
function defaults(){return {settings:{base:0,baseDate:dkey(new Date(Date.now()-86400000)),rate:0,place:'Local de trabalho',lat:null,lon:null,radius:150,auto:false,schedule:Array.from({length:7},(_,i)=>({enabled:i>0&&i<6,start:'08:00',end:'17:00',break:60}))},entries:[],overrides:{},adjustments:[],pausedDate:null}}
function validData(x){
 const s=x?.settings, now=Date.now()+60000, today=dkey();
 if(!obj(s)||!finite(s.base)||!dateOk(s.baseDate)||s.baseDate>today||!finite(s.rate)||s.rate<0||typeof s.place!=='string'||s.place.length>180||typeof s.auto!=='boolean'||!finite(s.radius)||s.radius<50||s.radius>1000||((s.lat===null)!==(s.lon===null))||(s.lat!==null&&(!finite(s.lat)||!finite(s.lon)||Math.abs(s.lat)>90||Math.abs(s.lon)>180))||(s.auto&&s.lat===null)||!Array.isArray(s.schedule)||s.schedule.length!==7||s.schedule.some(v=>!obj(v)||typeof v.enabled!=='boolean'||!tm(v.start)||!tm(v.end)||!finite(v.break)||v.break<0||v.break>720||(v.enabled&&toM(v.end)-toM(v.start)<v.break)))return false;
 if(!Array.isArray(x.entries)||!Array.isArray(x.adjustments)||!obj(x.overrides)||!(x.pausedDate==null||dateOk(x.pausedDate)))return false;
 if(x.entries.some(e=>!obj(e)||typeof e.id!=='string'||e.id.length>100||!finite(e.start)||e.start>now||(e.end!==null&&(!finite(e.end)||e.end<=e.start||e.end>now||e.end-e.start>7*86400000))||typeof e.note!=='string'||e.note.length>180||typeof e.source!=='string'||e.source.length>100))return false;
 if(new Set(x.entries.map(e=>e.id)).size!==x.entries.length)return false;
 const ordered=[...x.entries].sort((a,b)=>a.start-b.start);for(let i=1;i<ordered.length;i++)if(ordered[i].start<(ordered[i-1].end??Infinity))return false;
 if(x.adjustments.some(a=>!obj(a)||typeof a.id!=='string'||!dateOk(a.date)||a.date>today||!finite(a.minutes)||typeof a.note!=='string'||a.note.length>180))return false;
 if(Object.entries(x.overrides).some(([k,o])=>!dateOk(k)||k>today||!obj(o)||!['holiday','absence','custom'].includes(o.type)||!finite(o.minutes)||o.minutes<0||o.minutes>1440))return false;
 return true;
}
async function request(path,{method='GET',body,key=SERVICE,token=key,prefer}={}){
 const headers={'Content-Type':'application/json',apikey:key,Authorization:'Bearer '+token};if(prefer)headers.Prefer=prefer;
 const res=await fetch(URL+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
 const txt=await res.text();let payload=null;try{payload=txt?JSON.parse(txt):null}catch{}
 if(!res.ok){const msg=payload?.message||payload?.msg||payload?.error_description||payload?.error||'Operação indisponível.';
   if(res.status===401||res.status===403)throw new HttpError('Sessão inválida ou acesso negado.',res.status);
   if(res.status===409||payload?.code==='40001')throw new HttpError('Dados alterados em outro aparelho. Atualize e tente novamente.',409);
   if(res.status===429)throw new HttpError('Muitas tentativas. Aguarde alguns minutos.',429);
   // Do not expose database internals or service credentials.
   if(path.startsWith('/rest/v1/rpc/'))throw new HttpError(typeof msg==='string'&&msg.length<220?msg:'Não foi possível concluir a operação.',400);
   throw new HttpError(path.startsWith('/auth/v1/admin')?'Não foi possível cadastrar ou atualizar a conta. Verifique se o código já existe.':'Não foi possível concluir a operação.',400);
 }
 return payload;
}
const selectProfile=async id=>(await request('/rest/v1/mp_profiles?id=eq.'+encodeURIComponent(id)+'&select=*'))[0];
const publicProfile=(p,includeData=true)=>({id:p.id,code:p.code,name:p.name,role:p.role,mustChange:p.must_change,created:p.created,revision:p.revision,updatedAt:p.updated_at,...(includeData&&!p.must_change?{data:p.data}:{})});
const patchProfile=async (id,data)=>(await request('/rest/v1/mp_profiles?id=eq.'+encodeURIComponent(id),{method:'PATCH',body:data,prefer:'return=representation'}))[0];
async function createProfile(code,name,role,password,data,mustChange){
 let user;
 try{
  user=await request('/auth/v1/admin/users',{method:'POST',body:{email:email(code),password,email_confirm:true,app_metadata:{mp_code:code}}});
  const id=user.id||user.user?.id;assert(id,'Não foi possível criar a conta.');
  const rows=await request('/rest/v1/mp_profiles',{method:'POST',body:{id,code,name,role,must_change:mustChange,data},prefer:'return=representation'});return rows[0];
 }catch(err){const id=user?.id||user?.user?.id;if(id){try{await request('/auth/v1/admin/users/'+encodeURIComponent(id),{method:'DELETE'})}catch{}}throw err}
}
async function identity(req){
 const auth=req.headers.get('Authorization')||'';if(!auth.startsWith('Bearer '))deny();
 const token=auth.slice(7);if(token.length>5000)deny();
 const user=await request('/auth/v1/user',{key:PUBLIC,token});
 const p=await selectProfile(user.id);if(!p)deny();
 // The token is verified by Auth; never trust user-editable metadata for roles.
 let iat=0;try{const b=token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/');iat=JSON.parse(atob(b)).iat||0}catch{}
 if(iat<p.credentials_after)throw new HttpError('Senha alterada. Entre novamente.',401);
 return {p,user,token};
}
const requireAdmin=p=>{if(p.role!=='admin'||p.must_change)deny()};
const requireReady=p=>{if(p.must_change)throw new HttpError('Redefina a senha antes de continuar.',403)};
const sha=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const staffCodes=async()=>(await request('/rest/v1/mp_profiles?select=id,code,name,role,must_change,created,revision,updated_at,data&order=code.asc'));
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
 if(req.method!=='POST')return response({error:'Método inválido.'},405);
 if(!URL||!SERVICE||!PUBLIC)return response({error:'Serviço não configurado.'},503);
 try{
  const raw=await req.text();if(raw.length>2300000)throw new HttpError('Arquivo muito grande.',413);const b=JSON.parse(raw);assert(obj(b));
  if(b.action==='bootstrap'){
   assert(typeof b.setup==='string'&&b.setup.length===48&&await sha(b.setup)===SETUP_HASH,'Código de ativação incorreto.');
   assert(passOk(b.password,12),'Use uma senha de administrador de pelo menos 12 caracteres.');
   const admins=await request('/rest/v1/mp_profiles?role=eq.admin&select=id&limit=1');assert(admins.length===0,'A administração já está configurada.');
   await createProfile('ADMIN','Administrador','admin',b.password,defaults(),false);
   return response({ok:true});
  }
  const {p,token}=await identity(req);
  if(b.action==='me')return response({profile:publicProfile(p)});
  if(b.action==='password'){
   if(!passOk(b.newPassword,p.role==='admin'?12:8)||typeof b.oldPassword!=='string'||b.oldPassword===b.newPassword)throw new HttpError('Escolha uma senha nova, diferente da atual.');
   try{await request('/auth/v1/token?grant_type=password',{method:'POST',key:PUBLIC,body:{email:email(p.code),password:b.oldPassword}})}catch{throw new HttpError('A senha atual está incorreta.')}
   // Block old access tokens and require a new login after changing the password.
   await patchProfile(p.id,{must_change:true,credentials_after:Math.floor(Date.now()/1000)});
   await request('/auth/v1/admin/users/'+p.id,{method:'PUT',body:{password:b.newPassword}});
   await patchProfile(p.id,{must_change:false,credentials_after:Math.floor(Date.now()/1000)+1});
   try{await request('/auth/v1/logout?scope=global',{method:'POST',key:PUBLIC,token})}catch{}
   return response({ok:true});
  }
  requireReady(p);
  if(b.action==='punch'){
   if(p.role!=='employee')deny();
   assert([b.lat,b.lon,b.accuracy].every(finite),'GPS inválido.');
   const r=await request('/rest/v1/rpc/mp_punch',{method:'POST',body:{p_actor:p.id,p_lat:b.lat,p_lon:b.lon,p_accuracy:b.accuracy}});
   return response({...r,profile:publicProfile(r.profile)});
  }
  requireAdmin(p);
  if(b.action==='list')return response({profiles:(await staffCodes()).map(x=>publicProfile(x))});
  if(b.action==='get'){
   assert(typeof b.target==='string');const x=await selectProfile(b.target);assert(x,'Perfil não encontrado.');
   return response({profile:{...publicProfile(x,false),data:x.data}});
  }
  if(b.action==='staff_create'){
   const code=String(b.code||'').trim().toUpperCase(),name=String(b.name||'').trim();
   assert(codeOk(code)&&code!=='ADMIN'&&name.length>0&&name.length<=100,'Código ou nome inválido.');
   assert(passOk(b.password),'Senha inicial precisa ter pelo menos 8 caracteres.');
   const data=defaults();data.settings={...p.data.settings,base:0,baseDate:data.settings.baseDate,auto:p.data.settings.lat!==null&&p.data.settings.lon!==null};
   const created=await createProfile(code,name,'employee',b.password,data,true);
   return response({profile:publicProfile(created,false)});
  }
  if(b.action==='staff_reset'){
   assert(typeof b.target==='string'&&passOk(b.password),'Informe a senha inicial (mínimo 8 caracteres).');
   const x=await selectProfile(b.target);if(!x||x.role!=='employee')deny();
   await patchProfile(x.id,{must_change:true,credentials_after:Math.floor(Date.now()/1000)+1});
   await request('/auth/v1/admin/users/'+x.id,{method:'PUT',body:{password:b.password}});
   return response({ok:true});
  }
  if(b.action==='admin_save'){
   assert(typeof b.target==='string'&&Number.isSafeInteger(b.revision)&&validData(b.data),'Registros ou configurações inválidos.');
   assert(typeof b.reason==='string'&&b.reason.trim().length>=3&&b.reason.length<=300,'Informe o motivo da alteração.');
   const x=await request('/rest/v1/rpc/mp_admin_save',{method:'POST',body:{p_actor:p.id,p_target:b.target,p_revision:b.revision,p_data:b.data,p_reason:b.reason}});
   return response({profile:{...publicProfile(x,false),data:x.data}});
  }
  if(b.action==='audit'){
   assert(typeof b.target==='string');const target=await selectProfile(b.target);assert(target,'Perfil não encontrado.');
   const logs=await request('/rest/v1/mp_audit?target=eq.'+encodeURIComponent(target.id)+'&select=id,action,reason,created_at&order=created_at.desc&limit=50');
   return response({logs});
  }
  throw new HttpError('Operação desconhecida.',404);
 }catch(e){return response({error:e instanceof HttpError?e.message:'Não foi possível concluir a operação. Tente novamente.'},e instanceof HttpError?e.status:500)}
});
