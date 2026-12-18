create table public.mp_profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 code text not null unique check (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
 name text not null check (length(name) between 1 and 100),
 role text not null check (role in ('admin','employee')),
 must_change boolean not null default true,
 data jsonb not null,
 revision bigint not null default 0,
 created date not null default ((now() at time zone 'America/Sao_Paulo')::date),
 credentials_after bigint not null default 0,
 outside_at timestamptz,
 updated_at timestamptz not null default now()
);
create unique index mp_one_admin on public.mp_profiles(role) where role='admin';
create table public.mp_audit (
 id bigint generated always as identity primary key,
 actor uuid not null,
 target uuid not null,
 action text not null,
 reason text not null,
 before_data jsonb,
 after_data jsonb,
 created_at timestamptz not null default now()
);
create index mp_audit_target_idx on public.mp_audit(target,created_at desc);
alter table public.mp_profiles enable row level security;
alter table public.mp_audit enable row level security;
revoke all on public.mp_profiles,public.mp_audit from public,anon,authenticated;
grant select,insert,update,delete on public.mp_profiles to service_role;
grant select,insert on public.mp_audit to service_role;
grant usage,select on sequence public.mp_audit_id_seq to service_role;
-- Both tables are private to the server. No client role has table access.
create function public.mp_admin_save(p_actor uuid,p_target uuid,p_revision bigint,p_data jsonb,p_reason text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare t public.mp_profiles%rowtype; result public.mp_profiles%rowtype;
begin
 if not exists(select 1 from public.mp_profiles where id=p_actor and role='admin' and not must_change)
 then raise exception 'Apenas o administrador pode alterar horários.' using errcode='42501'; end if;
 if p_reason is null or length(trim(p_reason))<3 or length(p_reason)>300 then raise exception 'Informe o motivo da alteração.'; end if;
 if p_data is null or octet_length(p_data::text)>2000000 or jsonb_typeof(p_data)<>'object'
 or jsonb_typeof(p_data->'settings') is distinct from 'object'
 or jsonb_typeof(p_data->'entries') is distinct from 'array'
 or jsonb_typeof(p_data->'adjustments') is distinct from 'array'
 or jsonb_typeof(p_data->'overrides') is distinct from 'object'
 then raise exception 'Dados inválidos.'; end if;
 select * into t from public.mp_profiles where id=p_target for update;
 if not found then raise exception 'Perfil não encontrado.'; end if;
 if t.revision<>p_revision then raise exception 'Dados alterados em outro aparelho. Atualize e tente novamente.' using errcode='40001'; end if;
 update public.mp_profiles set data=p_data, revision=revision+1,outside_at=null,updated_at=now() where id=p_target returning * into result;
 insert into public.mp_audit(actor,target,action,reason,before_data,after_data) values(p_actor,p_target,'admin_update',trim(p_reason),t.data,p_data);
 return to_jsonb(result);
end $$;
revoke all on function public.mp_admin_save(uuid,uuid,bigint,jsonb,text) from public,anon,authenticated;
grant execute on function public.mp_admin_save(uuid,uuid,bigint,jsonb,text) to service_role;

create function public.mp_punch(p_actor uuid,p_lat double precision,p_lon double precision,p_accuracy double precision)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare t public.mp_profiles%rowtype; s jsonb; e jsonb; newdata jsonb; idx integer; dist double precision;
 rad double precision; wlat double precision; wlon double precision; nowts timestamptz:=clock_timestamp();
 ms bigint:=floor(extract(epoch from nowts)*1000);
 today text:=to_char(nowts at time zone 'America/Sao_Paulo','YYYY-MM-DD');
 is_inside boolean; is_outside boolean; action text; msg text; result public.mp_profiles%rowtype;
begin
 select * into t from public.mp_profiles where id=p_actor for update;
 if not found or t.role<>'employee' or t.must_change then raise exception 'Acesso não autorizado.' using errcode='42501'; end if;
 if p_lat is null or p_lon is null or p_accuracy is null or not (p_lat between -90 and 90 and p_lon between -180 and 180 and p_accuracy between 0.01 and 1000) then raise exception 'GPS inválido.'; end if;
 s:=t.data->'settings';
 if (s->>'auto') is distinct from 'true' or s->>'lat' is null or s->>'lon' is null or (t.data->>'pausedDate')=today then
 return jsonb_build_object('status','disabled','message','Automação indisponível: solicite a configuração ao administrador.','profile',to_jsonb(t));
 end if;
 wlat:=(s->>'lat')::double precision; wlon:=(s->>'lon')::double precision; rad:=(s->>'radius')::double precision;
 if not (wlat between -90 and 90 and wlon between -180 and 180 and rad between 50 and 1000) then raise exception 'Local de trabalho não configurado corretamente.'; end if;
 dist:=6371000*2*asin(sqrt(least(1.0,power(sin(radians(p_lat-wlat)/2),2)+cos(radians(wlat))*cos(radians(p_lat))*power(sin(radians(p_lon-wlon)/2),2))));
 is_inside:=p_accuracy<=least(100,rad*.65) and dist+p_accuracy<=rad;
 is_outside:=p_accuracy<=100 and dist-p_accuracy>=rad+35;
 select a.value,(a.ordinality-1)::integer into e,idx from jsonb_array_elements(t.data->'entries') with ordinality a(value,ordinality) where a.value->'end'='null'::jsonb limit 1;
 if e is not null and to_char(to_timestamp((e->>'start')::double precision/1000) at time zone 'America/Sao_Paulo','YYYY-MM-DD')<>today then
 update public.mp_profiles set outside_at=null where id=t.id;
 return jsonb_build_object('status','pending','message','Ponto aberto de outro dia. Peça ao administrador para corrigir.','profile',to_jsonb(t));
 end if;
 if is_inside then
 update public.mp_profiles set outside_at=null where id=t.id;
 if e is null then
 -- Avoid overlap with a recent existing period, including administrator corrections.
 if exists(select 1 from jsonb_array_elements(t.data->'entries') a where (a->>'end')::bigint>ms) then
 return jsonb_build_object('status','pending','message','Registro futuro ou sobreposto; solicite revisão.','profile',to_jsonb(t)); end if;
 newdata:=jsonb_set(t.data,'{entries}',(t.data->'entries')||jsonb_build_array(jsonb_build_object('id',gen_random_uuid()::text,'start',ms,'end',null,'source','GPS','note','','review',true)));
 action:='gps_in'; msg:='Entrada automática registrada.';
 else msg:='No trabalho. Jornada em andamento.'; end if;
 elsif is_outside and e is not null then
 if t.outside_at is null or nowts-t.outside_at>interval '90 seconds' then
 update public.mp_profiles set outside_at=nowts where id=t.id;
 msg:='Possível saída. Aguardando confirmação do GPS.';
 elsif nowts-t.outside_at>=interval '15 seconds' and ms>(e->>'start')::bigint then
 newdata:=jsonb_set(t.data,array['entries',idx::text], e||jsonb_build_object('end',ms,'source','GPS','review',true));
 action:='gps_out'; msg:='Saída automática registrada.';
 else msg:='Aguardando nova leitura para confirmar a saída.'; end if;
 else
 update public.mp_profiles set outside_at=null where id=t.id;
 msg:=case when is_outside then 'Fora do trabalho.' else 'Localização imprecisa. Nenhum ponto alterado.' end;
 end if;
 if newdata is not null then
 update public.mp_profiles set data=newdata,revision=revision+1,outside_at=null,updated_at=now() where id=t.id returning * into result;
 insert into public.mp_audit(actor,target,action,reason,before_data,after_data)
 values(t.id,t.id,action,'GPS; horário do servidor',null,jsonb_build_object('server_time',nowts,'accuracy_m',round(p_accuracy::numeric),'distance_m',round(dist::numeric)));
 else select * into result from public.mp_profiles where id=t.id; end if;
 return jsonb_build_object('status',coalesce(action,case when is_inside then 'inside' when is_outside then 'outside' else 'uncertain' end),'message',msg,'profile',to_jsonb(result),'distance_m',round(dist::numeric),'accuracy_m',round(p_accuracy::numeric));
end $$;
revoke all on function public.mp_punch(uuid,double precision,double precision,double precision) from public,anon,authenticated;
grant execute on function public.mp_punch(uuid,double precision,double precision,double precision) to service_role;
