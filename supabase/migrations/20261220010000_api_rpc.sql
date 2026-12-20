create table if not exists public.meta (id int primary key, version bigint not null default 0);
insert into public.meta (id, version) values (1, 0) on conflict (id) do nothing;
alter table public.meta enable row level security;
revoke all on public.meta from anon, authenticated;

create or replace function public.api_load() returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'version', (select version from public.meta where id = 1),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('rid', rid, 'sheet', sheet, 'data', data) order by pos) from public.records), '[]'::jsonb)
  );
$$;

create or replace function public.api_apply(p_version bigint, p_ops jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v bigint;
  op jsonb;
begin
  select version into v from public.meta where id = 1 for update;
  if v <> p_version then
    raise exception 'CONFLICT';
  end if;
  for op in select value from jsonb_array_elements(p_ops) loop
    if op->>'t' = 'rw' then
      delete from public.records where sheet = op->>'sheet';
    end if;
    if op->>'t' in ('ins', 'rw') then
      insert into public.records (rid, sheet, data)
      select (t.x->>'rid')::uuid, op->>'sheet', t.x->'data'
      from jsonb_array_elements(op->'rows') with ordinality as t(x, n)
      order by t.n;
    elsif op->>'t' = 'upd' then
      update public.records set data = op->'data', updated_at = now() where rid = (op->>'rid')::uuid;
    elsif op->>'t' = 'del' then
      delete from public.records where rid = (op->>'rid')::uuid;
    end if;
  end loop;
  update public.meta set version = v + 1 where id = 1;
  return v + 1;
end;
$$;

revoke all on function public.api_load() from public, anon, authenticated;
revoke all on function public.api_apply(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.api_load() to service_role;
grant execute on function public.api_apply(bigint, jsonb) to service_role;
