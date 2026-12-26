-- ============================================================================
-- AI Visibility Tracker (IA_Tracking) - Esquema PostgreSQL para Supabase
-- ============================================================================
-- Ejecuta este script en el SQL Editor de tu proyecto Supabase.
-- Incluye:
--   1. public.profiles          (perfiles vinculados a auth.users)
--   2. public.queries           (grupos de monitoreo, keywords, competidores y prompts)
--   3. public.tracking_results  (histórico de mediciones por modelo y keyword)
--   4. Índices de rendimiento
--   5. Trigger para actualizar updated_at automáticamente
--   6. Políticas Row Level Security (RLS)
-- ============================================================================

-- Extensión necesaria para gen_random_uuid() (habilitada por defecto en Supabase)
create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Perfiles de usuario (futuro soporte multi-usuario con Supabase Auth)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    email text unique not null,
    full_name text,
    role text not null default 'user' check (role in ('user', 'admin')),
    created_at timestamptz not null default now()
);

-- Crear perfil automáticamente al registrarse un usuario en Supabase Auth
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
    insert into public.profiles (id, email, full_name)
    values (
        new.id,
        new.email,
        coalesce(new.raw_user_meta_data ->> 'full_name', '')
    )
    on conflict (id) do nothing;
    return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 2. Queries de monitoreo
-- ----------------------------------------------------------------------------
create table if not exists public.queries (
    id uuid default gen_random_uuid() primary key,
    user_id uuid references public.profiles(id) on delete set null,
    name text not null,
    keywords jsonb not null default '[]'::jsonb,
    competitors jsonb not null default '[]'::jsonb,
    prompts jsonb not null default '{}'::jsonb,
    models jsonb not null default '[]'::jsonb,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 3. Resultados de tracking
-- ----------------------------------------------------------------------------
create table if not exists public.tracking_results (
    id uuid default gen_random_uuid() primary key,
    query_id uuid not null references public.queries(id) on delete cascade,
    keyword text not null,
    model_id text not null,
    prompt_text text,
    question_text text,
    language text not null default 'Español',
    response_text text,
    sources jsonb not null default '[]'::jsonb,
    competitors_found jsonb not null default '[]'::jsonb,
    position integer,
    visibility numeric(5,2) not null default 0,
    elapsed_seconds numeric(8,3),
    tracked_at timestamptz not null default now()
);

-- ----------------------------------------------------------------------------
-- 4. Índices de rendimiento
-- ----------------------------------------------------------------------------
create index if not exists idx_tracking_results_query_id
    on public.tracking_results (query_id);

create index if not exists idx_tracking_results_tracked_at
    on public.tracking_results (tracked_at desc);

create index if not exists idx_tracking_results_keyword
    on public.tracking_results (keyword);

create index if not exists idx_queries_updated_at
    on public.queries (updated_at desc);

create index if not exists idx_queries_user_id
    on public.queries (user_id);

-- ----------------------------------------------------------------------------
-- 5. Trigger para auto-actualizar queries.updated_at
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

drop trigger if exists trg_queries_set_updated_at on public.queries;
create trigger trg_queries_set_updated_at
    before update on public.queries
    for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Row Level Security (RLS)
-- ----------------------------------------------------------------------------
-- Nota: El rol service_role (usado por el backend Flask vía
-- SUPABASE_SERVICE_ROLE_KEY) ignora RLS automáticamente.

alter table public.profiles enable row level security;
alter table public.queries enable row level security;
alter table public.tracking_results enable row level security;

-- Políticas para profiles
drop policy if exists "Users can view own profile" on public.profiles;
create policy "Users can view own profile"
    on public.profiles for select
    to authenticated
    using ((select auth.uid()) = id);

drop policy if exists "Users can update own profile" on public.profiles;
create policy "Users can update own profile"
    on public.profiles for update
    to authenticated
    using ((select auth.uid()) = id)
    with check ((select auth.uid()) = id);

-- Políticas para queries
drop policy if exists "Users can view own or unassigned queries" on public.queries;
create policy "Users can view own or unassigned queries"
    on public.queries for select
    to authenticated
    using ((select auth.uid()) = user_id or user_id is null);

drop policy if exists "Users can insert own queries" on public.queries;
create policy "Users can insert own queries"
    on public.queries for insert
    to authenticated
    with check ((select auth.uid()) = user_id or user_id is null);

drop policy if exists "Users can update own queries" on public.queries;
create policy "Users can update own queries"
    on public.queries for update
    to authenticated
    using ((select auth.uid()) = user_id or user_id is null)
    with check ((select auth.uid()) = user_id or user_id is null);

drop policy if exists "Users can delete own queries" on public.queries;
create policy "Users can delete own queries"
    on public.queries for delete
    to authenticated
    using ((select auth.uid()) = user_id or user_id is null);

-- Políticas para tracking_results (heredan visibilidad de su query padre)
drop policy if exists "Users can view tracking results for visible queries" on public.tracking_results;
create policy "Users can view tracking results for visible queries"
    on public.tracking_results for select
    to authenticated
    using (
        exists (
            select 1 from public.queries q
            where q.id = tracking_results.query_id
              and (q.user_id = (select auth.uid()) or q.user_id is null)
        )
    );

drop policy if exists "Users can insert tracking results for visible queries" on public.tracking_results;
create policy "Users can insert tracking results for visible queries"
    on public.tracking_results for insert
    to authenticated
    with check (
        exists (
            select 1 from public.queries q
            where q.id = tracking_results.query_id
              and (q.user_id = (select auth.uid()) or q.user_id is null)
        )
    );
