-- SignOff: Supabase (PostgreSQL) Schema
-- Paste this into your Supabase Dashboard -> SQL Editor -> New Query -> Run

create extension if not exists "pgcrypto";

create table if not exists public.proposals (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  client_name text not null,
  client_email text default '',
  company_name text default 'SignOff Studio',
  summary text default '',
  timeline text default '',
  notes text default '',
  currency text not null default 'USD',
  tax_rate numeric(5,2) not null default 0,
  valid_until date,
  status text not null default 'draft'
    check (status in ('draft', 'published', 'approved', 'changes_requested')),
  view_count integer not null default 0,
  approved_by text,
  approved_email text,
  approved_at timestamptz,
  client_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.line_items (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.proposals(id) on delete cascade,
  label text not null,
  description text default '',
  qty numeric(10,2) not null default 1,
  unit_price numeric(12,2) not null default 0,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_proposals_slug on public.proposals(slug);
create index if not exists idx_proposals_status on public.proposals(status);
create index if not exists idx_line_items_proposal_id on public.line_items(proposal_id);

-- Auto-update updated_at on proposals
create or replace function public.set_updated_at()
returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists trg_proposals_updated_at on public.proposals;
create trigger trg_proposals_updated_at
before update on public.proposals
for each row execute function public.set_updated_at();

-- Row Level Security (RLS)
-- Recommended: use SUPABASE_SERVICE_ROLE_KEY on the Express server (bypasses RLS).
-- If you use SUPABASE_ANON_KEY on the server for a quick MVP demo, keep these policies enabled:
alter table public.proposals enable row level security;
alter table public.line_items enable row level security;

drop policy if exists "Allow server access to proposals" on public.proposals;
create policy "Allow server access to proposals"
  on public.proposals for all
  using (true)
  with check (true);

drop policy if exists "Allow server access to line_items" on public.line_items;
create policy "Allow server access to line_items"
  on public.line_items for all
  using (true)
  with check (true);

-- Explicit table grants for Supabase API roles
grant usage on schema public to anon, authenticated, service_role;
grant all on table public.proposals to anon, authenticated, service_role;
grant all on table public.line_items to anon, authenticated, service_role;
