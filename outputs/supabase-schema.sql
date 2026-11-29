create table if not exists public.ascend_user_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint ascend_user_state_object check (jsonb_typeof(state) = 'object')
);

alter table public.ascend_user_state enable row level security;

grant select, insert, update on public.ascend_user_state to authenticated;

drop policy if exists "Users can read their own ASCEND state"
  on public.ascend_user_state;
create policy "Users can read their own ASCEND state"
  on public.ascend_user_state for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can create their own ASCEND state"
  on public.ascend_user_state;
create policy "Users can create their own ASCEND state"
  on public.ascend_user_state for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update their own ASCEND state"
  on public.ascend_user_state;
create policy "Users can update their own ASCEND state"
  on public.ascend_user_state for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
