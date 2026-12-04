-- Atomic SaaS onboarding: create tenant, owner, first branch and first terminal.
create or replace function public.bootstrap_company_with_terminal(
  p_legal_name text,
  p_trade_name text,
  p_branch_name text,
  p_branch_code text,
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
  v_company_id uuid;
  v_branch_id uuid;
  v_terminal_id uuid;
  v_branch_code text := upper(trim(coalesce(p_branch_code, 'MATRIZ')));
  v_terminal_code text;
begin
  if v_user_id is null then
    raise exception 'authentication_required' using errcode = '28000';
  end if;
  if length(trim(coalesce(p_legal_name, ''))) < 2
     or length(trim(coalesce(p_trade_name, ''))) < 2
     or length(trim(coalesce(p_branch_name, ''))) < 2
     or length(trim(coalesce(p_terminal_name, ''))) < 2
     or p_installation_id is null then
    raise exception 'invalid_onboarding_data' using errcode = '22023';
  end if;
  if exists(select 1 from public.terminals t where t.installation_id = p_installation_id) then
    raise exception 'installation_already_registered' using errcode = '23505';
  end if;

  insert into public.companies(legal_name, trade_name)
  values(trim(p_legal_name), trim(p_trade_name))
  returning id into v_company_id;

  insert into public.company_memberships(company_id, user_id, role, status)
  values(v_company_id, v_user_id, 'owner', 'active');

  insert into public.branches(company_id, code, name)
  values(v_company_id, coalesce(nullif(v_branch_code, ''), 'MATRIZ'), trim(p_branch_name))
  returning id into v_branch_id;

  v_terminal_code := 'PDV-' || upper(substr(replace(p_installation_id::text, '-', ''), 1, 8));
  insert into public.terminals(
    company_id, branch_id, terminal_code, display_name, installation_id,
    app_version, platform, status, last_seen_at
  ) values (
    v_company_id, v_branch_id, v_terminal_code, trim(p_terminal_name),
    p_installation_id, left(coalesce(p_app_version, ''), 40), 'windows', 'active', now()
  ) returning id into v_terminal_id;

  return jsonb_build_object(
    'company_id', v_company_id,
    'branch_id', v_branch_id,
    'terminal_id', v_terminal_id
  );
end;
$$;

revoke all on function public.bootstrap_company_with_terminal(text,text,text,text,text,uuid,text) from public, anon;
grant execute on function public.bootstrap_company_with_terminal(text,text,text,text,text,uuid,text) to authenticated;
