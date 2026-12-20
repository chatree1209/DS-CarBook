create table if not exists public.records (
  rid uuid primary key default gen_random_uuid(),
  pos bigint generated always as identity,
  sheet text not null,
  data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists records_sheet_pos_idx on public.records (sheet, pos);
create index if not exists records_pos_idx on public.records (pos);
alter table public.records enable row level security;
revoke all on public.records from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('uploads', 'uploads', true, 10485760, array['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
