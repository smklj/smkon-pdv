-- SMKON PDV SaaS foundation. Additive; existing local SQLite data is untouched.
create extension if not exists pgcrypto;
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

create table public.companies (
 id uuid primary key default gen_random_uuid(),
 legal_name text not null, trade_name text not null, tax_document text,
 status text not null default 'active' check(status in ('active','suspended','closed')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.company_memberships (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null check(role in ('owner','admin','manager','cashier','inventory','viewer')),
 status text not null default 'active' check(status in ('invited','active','suspended')),
 created_at timestamptz not null default now(), unique(company_id,user_id)
);
create index company_memberships_user_idx on public.company_memberships(user_id,status);
create index company_memberships_company_idx on public.company_memberships(company_id,role);

create table public.branches (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 code text not null, name text not null, tax_document text, phone text, email text,
 address jsonb not null default '{}'::jsonb,
 timezone text not null default 'America/Sao_Paulo',
 status text not null default 'active' check(status in ('active','inactive')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(company_id,code), unique(company_id,id)
);
create index branches_company_idx on public.branches(company_id,status);

create table public.terminals (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 branch_id uuid not null, terminal_code text not null, display_name text not null,
 installation_id uuid not null, app_version text, platform text not null default 'windows',
 status text not null default 'pending' check(status in ('pending','active','revoked','blocked')),
 last_seen_at timestamptz, created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(company_id,branch_id) references public.branches(company_id,id) on delete cascade,
 unique(company_id,terminal_code), unique(installation_id)
);
create index terminals_branch_idx on public.terminals(company_id,branch_id,status);

create table public.licenses (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 license_type text not null check(license_type in ('subscription','lifetime','trial')),
 plan_code text not null,
 status text not null default 'pending' check(status in ('pending','active','past_due','expired','suspended','revoked')),
 max_branches integer not null default 1 check(max_branches>0),
 max_terminals integer not null default 1 check(max_terminals>0),
 starts_at timestamptz, expires_at timestamptz, external_customer_id text,
 external_subscription_id text, metadata jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index licenses_company_status_idx on public.licenses(company_id,status);

create table public.company_subscriptions (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 provider text not null, provider_customer_id text, provider_subscription_id text unique,
 plan_code text not null,
 status text not null check(status in ('trialing','active','past_due','cancelled','incomplete','paused')),
 current_period_start timestamptz, current_period_end timestamptz,
 cancel_at_period_end boolean not null default false, metadata jsonb not null default '{}'::jsonb,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index subscriptions_company_idx on public.company_subscriptions(company_id,status);

create table public.sync_events (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 branch_id uuid not null, terminal_id uuid references public.terminals(id) on delete set null,
 entity_type text not null, entity_id text not null,
 operation text not null check(operation in ('upsert','delete')),
 payload jsonb not null default '{}'::jsonb, client_event_id uuid not null,
 client_created_at timestamptz not null, server_received_at timestamptz not null default now(),
 sync_status text not null default 'accepted' check(sync_status in ('accepted','processed','rejected')),
 error_code text,
 foreign key(company_id,branch_id) references public.branches(company_id,id) on delete cascade,
 unique(company_id,client_event_id)
);
create index sync_events_company_received_idx on public.sync_events(company_id,server_received_at);
create index sync_events_branch_received_idx on public.sync_events(company_id,branch_id,server_received_at);
create index sync_events_terminal_idx on public.sync_events(terminal_id);

create table public.company_audit_logs (
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete cascade,
 branch_id uuid, actor_user_id uuid references auth.users(id) on delete set null,
 action text not null, resource_type text not null, resource_id text,
 details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
 foreign key(company_id,branch_id) references public.branches(company_id,id) on delete set null
);
create index company_audit_logs_company_created_idx on public.company_audit_logs(company_id,created_at desc);
create index company_audit_logs_actor_idx on public.company_audit_logs(actor_user_id);
create index company_audit_logs_company_branch_idx on public.company_audit_logs(company_id,branch_id);

create or replace function private.has_company_role(p_company_id uuid,p_roles text[] default null)
returns boolean language sql stable security definer set search_path=''
as $$
 select exists(select 1 from public.company_memberships m
  where m.company_id=p_company_id and m.user_id=(select auth.uid())
   and m.status='active' and (p_roles is null or m.role=any(p_roles)));
$$;
revoke all on function private.has_company_role(uuid,text[]) from public,anon;
grant execute on function private.has_company_role(uuid,text[]) to authenticated;

create or replace function private.create_company_with_owner_impl(
 p_legal_name text,p_trade_name text,p_branch_name text,p_branch_code text
) returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_user_id uuid := auth.uid(); v_company_id uuid; v_branch_id uuid;
begin
 if v_user_id is null then raise exception 'authentication_required' using errcode='28000'; end if;
 if length(trim(coalesce(p_legal_name,'')))<2 or length(trim(coalesce(p_trade_name,'')))<2
  or length(trim(coalesce(p_branch_name,'')))<2 then
  raise exception 'invalid_company_data' using errcode='22023';
 end if;
 insert into public.companies(legal_name,trade_name) values(trim(p_legal_name),trim(p_trade_name)) returning id into v_company_id;
 insert into public.company_memberships(company_id,user_id,role,status) values(v_company_id,v_user_id,'owner','active');
 insert into public.branches(company_id,code,name) values(v_company_id,upper(trim(coalesce(p_branch_code,'MATRIZ'))),trim(p_branch_name)) returning id into v_branch_id;
 return jsonb_build_object('company_id',v_company_id,'branch_id',v_branch_id);
end; $$;
revoke all on function private.create_company_with_owner_impl(text,text,text,text) from public,anon;
grant execute on function private.create_company_with_owner_impl(text,text,text,text) to authenticated;

create or replace function public.create_company_with_owner(
 p_legal_name text,p_trade_name text,p_branch_name text,p_branch_code text default 'MATRIZ'
) returns jsonb language sql security invoker set search_path=''
as $$ select private.create_company_with_owner_impl(p_legal_name,p_trade_name,p_branch_name,p_branch_code); $$;
revoke all on function public.create_company_with_owner(text,text,text,text) from public,anon;
grant execute on function public.create_company_with_owner(text,text,text,text) to authenticated;

alter table public.companies enable row level security;
alter table public.company_memberships enable row level security;
alter table public.branches enable row level security;
alter table public.terminals enable row level security;
alter table public.licenses enable row level security;
alter table public.company_subscriptions enable row level security;
alter table public.sync_events enable row level security;
alter table public.company_audit_logs enable row level security;

create policy companies_member_read on public.companies for select to authenticated using(private.has_company_role(id));
create policy companies_owner_admin_update on public.companies for update to authenticated
 using(private.has_company_role(id,array['owner','admin'])) with check(private.has_company_role(id,array['owner','admin']));
create policy memberships_read_self_or_admin on public.company_memberships for select to authenticated
 using(user_id=(select auth.uid()) or private.has_company_role(company_id,array['owner','admin']));
create policy memberships_admin_insert on public.company_memberships for insert to authenticated
 with check(private.has_company_role(company_id,array['owner','admin']));
create policy memberships_admin_update on public.company_memberships for update to authenticated
 using(private.has_company_role(company_id,array['owner','admin'])) with check(private.has_company_role(company_id,array['owner','admin']));

create policy branches_member_select on public.branches for select to authenticated using(private.has_company_role(company_id));
create policy branches_admin_insert on public.branches for insert to authenticated with check(private.has_company_role(company_id,array['owner','admin','manager']));
create policy branches_admin_update on public.branches for update to authenticated
 using(private.has_company_role(company_id,array['owner','admin','manager'])) with check(private.has_company_role(company_id,array['owner','admin','manager']));
create policy branches_admin_delete on public.branches for delete to authenticated using(private.has_company_role(company_id,array['owner','admin','manager']));

create policy terminals_admin_select on public.terminals for select to authenticated using(private.has_company_role(company_id,array['owner','admin','manager']));
create policy terminals_admin_insert on public.terminals for insert to authenticated with check(private.has_company_role(company_id,array['owner','admin']));
create policy terminals_admin_update on public.terminals for update to authenticated
 using(private.has_company_role(company_id,array['owner','admin'])) with check(private.has_company_role(company_id,array['owner','admin']));
create policy terminals_admin_delete on public.terminals for delete to authenticated using(private.has_company_role(company_id,array['owner','admin']));

create policy sync_events_member_read on public.sync_events for select to authenticated using(private.has_company_role(company_id));
create policy sync_events_member_insert on public.sync_events for insert to authenticated
 with check(private.has_company_role(company_id) and exists(
  select 1 from public.branches b where b.id=branch_id and b.company_id=sync_events.company_id));
create policy audit_logs_admin_read on public.company_audit_logs for select to authenticated
 using(private.has_company_role(company_id,array['owner','admin','manager']));
create policy audit_logs_member_insert on public.company_audit_logs for insert to authenticated
 with check(private.has_company_role(company_id));

-- Billing and entitlements are server-only: no authenticated policies or grants.
grant select,update on public.companies to authenticated;
grant select,insert,update on public.company_memberships to authenticated;
grant select,insert,update,delete on public.branches to authenticated;
grant select,insert,update,delete on public.terminals to authenticated;
grant select,insert on public.sync_events to authenticated;
grant select,insert on public.company_audit_logs to authenticated;
