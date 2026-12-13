-- One-time, hashed invitations for securely attaching another SMKON terminal
-- to an existing company/branch. No local SQLite data is modified.
create table public.terminal_invitations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  branch_id uuid not null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_role text not null check (invited_role in ('manager','cashier','inventory','viewer')),
  created_by uuid not null references auth.users(id) on delete restrict,
  expires_at timestamptz not null,
  used_at timestamptz,
  redeemed_by uuid references auth.users(id) on delete set null,
  redeemed_installation_id uuid,
  created_at timestamptz not null default now(),
  foreign key (company_id, branch_id)
    references public.branches(company_id, id) on delete cascade
);

create index terminal_invitations_company_created_idx
  on public.terminal_invitations(company_id, created_at desc);
create index terminal_invitations_expiry_idx
  on public.terminal_invitations(expires_at)
  where used_at is null;

alter table public.terminal_invitations enable row level security;
revoke all on table public.terminal_invitations from public, anon, authenticated;

create or replace function public.create_terminal_invitation(
  p_company_id uuid,
  p_branch_id uuid,
  p_role text,
  p_token_hash text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation_id uuid;
  v_expires_at timestamptz := now() + interval '30 minutes';
begin
  if auth.uid() is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_company_id is null or p_branch_id is null
     or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_role is null or p_role not in ('manager','cashier','inventory','viewer') then
    raise exception 'invalid_invitation_data' using errcode = '22023';
  end if;
  if not private.has_company_role(p_company_id, array['owner','admin']) then
    raise exception 'company_admin_required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.companies c
    join public.branches b on b.company_id = c.id
    where c.id = p_company_id and b.id = p_branch_id
      and c.status = 'active' and b.status = 'active'
  ) then
    raise exception 'company_or_branch_inactive' using errcode = '22023';
  end if;

  insert into public.terminal_invitations(
    company_id, branch_id, token_hash, invited_role, created_by, expires_at
  ) values (
    p_company_id, p_branch_id, lower(p_token_hash), p_role, auth.uid(), v_expires_at
  ) returning id into v_invitation_id;

  insert into public.company_audit_logs(
    company_id, branch_id, actor_user_id, action, resource_type, resource_id, details
  ) values (
    p_company_id, p_branch_id, auth.uid(), 'terminal.invitation.created',
    'terminal_invitation', v_invitation_id::text,
    jsonb_build_object('role', p_role, 'expires_at', v_expires_at)
  );

  return jsonb_build_object('invitation_id', v_invitation_id, 'expires_at', v_expires_at);
end;
$$;

revoke all on function public.create_terminal_invitation(uuid,uuid,text,text) from public, anon;
grant execute on function public.create_terminal_invitation(uuid,uuid,text,text) to authenticated;

create or replace function public.accept_terminal_invitation(
  p_token_hash text,
  p_terminal_name text,
  p_installation_id uuid,
  p_app_version text default null
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_invitation public.terminal_invitations%rowtype;
  v_membership public.company_memberships%rowtype;
  v_terminal public.terminals%rowtype;
  v_terminal_code text;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or length(trim(coalesce(p_terminal_name, ''))) < 2
     or length(trim(coalesce(p_terminal_name, ''))) > 80
     or p_installation_id is null then
    raise exception 'invalid_invitation_data' using errcode = '22023';
  end if;

  select * into v_invitation
  from public.terminal_invitations
  where token_hash = lower(p_token_hash)
  for update;

  if not found then
    raise exception 'invitation_invalid' using errcode = '22023';
  end if;

  -- A retried request from the same installation is idempotent, even if
  -- the original response was lost after the transaction committed.
  if v_invitation.used_at is not null then
    select * into v_terminal
    from public.terminals
    where installation_id = p_installation_id
      and company_id = v_invitation.company_id
      and branch_id = v_invitation.branch_id
      and status = 'active';
    if found and exists (
      select 1 from public.company_memberships m
      where m.company_id = v_invitation.company_id
        and m.user_id = v_user_id and m.status = 'active'
    ) then
      return jsonb_build_object(
        'company_id', v_terminal.company_id,
        'branch_id', v_terminal.branch_id,
        'terminal_id', v_terminal.id,
        'role', (select m.role from public.company_memberships m
          where m.company_id = v_terminal.company_id and m.user_id = v_user_id and m.status = 'active')
      );
    end if;
    raise exception 'invitation_already_used' using errcode = '23505';
  end if;

  if v_invitation.expires_at <= now() then
    raise exception 'invitation_expired' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.companies c
    join public.branches b on b.company_id = c.id
    where c.id = v_invitation.company_id and b.id = v_invitation.branch_id
      and c.status = 'active' and b.status = 'active'
  ) then
    raise exception 'company_or_branch_inactive' using errcode = '22023';
  end if;

  insert into public.company_memberships(company_id, user_id, role, status)
  values (v_invitation.company_id, v_user_id, v_invitation.invited_role, 'active')
  on conflict (company_id, user_id) do nothing;

  select * into v_membership
  from public.company_memberships
  where company_id = v_invitation.company_id and user_id = v_user_id;

  if not found or v_membership.status <> 'active' then
    raise exception 'company_membership_not_active' using errcode = '42501';
  end if;

  select * into v_terminal
  from public.terminals
  where installation_id = p_installation_id;

  if found then
    if v_terminal.company_id <> v_invitation.company_id
       or v_terminal.branch_id <> v_invitation.branch_id
       or v_terminal.status <> 'active' then
      raise exception 'installation_already_registered' using errcode = '23505';
    end if;
    update public.terminal_invitations
    set used_at = now(), redeemed_by = v_user_id,
        redeemed_installation_id = p_installation_id
    where id = v_invitation.id;
    return jsonb_build_object(
      'company_id', v_terminal.company_id,
      'branch_id', v_terminal.branch_id,
      'terminal_id', v_terminal.id,
      'role', v_membership.role
    );
  end if;

  v_terminal_code := 'PDV-' || upper(substr(replace(p_installation_id::text, '-', ''), 1, 12));
  insert into public.terminals(
    company_id, branch_id, terminal_code, display_name, installation_id,
    app_version, platform, status, last_seen_at
  ) values (
    v_invitation.company_id, v_invitation.branch_id, v_terminal_code,
    trim(p_terminal_name), p_installation_id, left(coalesce(p_app_version, ''), 40),
    'windows', 'active', now()
  ) returning * into v_terminal;

  update public.terminal_invitations
  set used_at = now(), redeemed_by = v_user_id,
      redeemed_installation_id = p_installation_id
  where id = v_invitation.id;

  insert into public.company_audit_logs(
    company_id, branch_id, actor_user_id, action, resource_type, resource_id, details
  ) values (
    v_invitation.company_id, v_invitation.branch_id, v_user_id,
    'terminal.invitation.redeemed', 'terminal', v_terminal.id::text,
    jsonb_build_object(
      'invitation_id', v_invitation.id,
      'terminal_code', v_terminal.terminal_code,
      'role', v_membership.role,
      'installation_id', p_installation_id
    )
  );

  return jsonb_build_object(
    'company_id', v_terminal.company_id,
    'branch_id', v_terminal.branch_id,
    'terminal_id', v_terminal.id,
    'role', v_membership.role
  );
end;
$$;

revoke all on function public.accept_terminal_invitation(text,text,uuid,text) from public, anon;
grant execute on function public.accept_terminal_invitation(text,text,uuid,text) to authenticated;
