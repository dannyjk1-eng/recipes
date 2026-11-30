-- Recipes app schema. Apply in the Supabase SQL editor (or via the CLI)
-- after creating the project. Row-level security is on from the start.

create extension if not exists "pgcrypto";

-- Profile
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  units text not null default 'metric' check (units in ('metric', 'imperial')),
  preferred_shop text not null default 'tesco',
  receipt_reminder boolean not null default true,
  display_name text,
  updated_at timestamptz not null default now()
);

create table if not exists public.recipes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null,
  servings numeric not null default 4,
  method text,
  source text,
  source_url text,
  notes text,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.recipe_ingredients (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.recipes (id) on delete cascade,
  name text not null,
  quantity numeric,
  unit text,
  aisle text,
  optional boolean not null default false,
  original_text text,
  note text,
  position integer not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.tags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  updated_at timestamptz not null default now(),
  unique (user_id, name)
);

create table if not exists public.recipe_tags (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references public.recipes (id) on delete cascade,
  tag_id uuid not null references public.tags (id) on delete cascade,
  updated_at timestamptz not null default now(),
  unique (recipe_id, tag_id)
);

create table if not exists public.shopping_lists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  is_weekly_template boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.shopping_list_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.shopping_lists (id) on delete cascade,
  name text not null,
  quantity numeric,
  unit text,
  aisle text,
  ticked boolean not null default false,
  source_recipe text,
  sort_order integer,
  notes text,
  updated_at timestamptz not null default now()
);

create table if not exists public.pantry_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  quantity numeric,
  unit text,
  updated_at timestamptz not null default now()
);

create table if not exists public.meal_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  week_start date not null,
  day text not null,
  recipe_id uuid references public.recipes (id) on delete set null,
  notes text,
  updated_at timestamptz not null default now()
);

create table if not exists public.recipe_shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  recipe_id uuid not null references public.recipes (id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.aisle_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  shop text not null,
  aisle text not null,
  sort_order integer not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.price_book (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  shop text not null,
  item_name text not null,
  pack_size text,
  price numeric,
  loyalty_flag text,
  source text,
  observed_on date,
  updated_at timestamptz not null default now()
);

create table if not exists public.receipt_aliases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  printed_name text not null,
  matched_item_name text not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.scan_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Helper: rows the signed-in user owns, or child rows of those.
alter table public.profiles enable row level security;
alter table public.recipes enable row level security;
alter table public.recipe_ingredients enable row level security;
alter table public.tags enable row level security;
alter table public.recipe_tags enable row level security;
alter table public.shopping_lists enable row level security;
alter table public.shopping_list_items enable row level security;
alter table public.pantry_items enable row level security;
alter table public.meal_plans enable row level security;
alter table public.recipe_shares enable row level security;
alter table public.aisle_orders enable row level security;
alter table public.price_book enable row level security;
alter table public.receipt_aliases enable row level security;
alter table public.scan_log enable row level security;

create policy "own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

create policy "own recipes" on public.recipes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own recipe ingredients" on public.recipe_ingredients
  for all using (exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = auth.uid()))
  with check (exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = auth.uid()));

create policy "own tags" on public.tags
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own recipe tags" on public.recipe_tags
  for all using (exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = auth.uid()))
  with check (exists (select 1 from public.recipes r where r.id = recipe_id and r.user_id = auth.uid()));

create policy "own lists" on public.shopping_lists
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own list items" on public.shopping_list_items
  for all using (exists (select 1 from public.shopping_lists l where l.id = list_id and l.user_id = auth.uid()))
  with check (exists (select 1 from public.shopping_lists l where l.id = list_id and l.user_id = auth.uid()));

create policy "own pantry" on public.pantry_items
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own meals" on public.meal_plans
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own shares" on public.recipe_shares
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Anyone who knows a share token can read the parent recipe later;
-- token lookup is done in an edge function. Direct table reads stay owner-only.

create policy "own aisle orders" on public.aisle_orders
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own prices" on public.price_book
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own aliases" on public.receipt_aliases
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "own scan log" on public.scan_log
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Auto-create a profile row when a user signs up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
