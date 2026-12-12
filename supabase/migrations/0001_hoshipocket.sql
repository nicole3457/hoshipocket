-- =====================================================================
-- HoshiPocket · base de datos (Supabase / PostgreSQL)
-- Pegar completo en Supabase → SQL Editor → Run. Se puede repetir sin daño.
--
-- Reglas de diseño:
--   * Cada fila pertenece a una persona y solo ella puede verla (RLS en todo).
--   * El progreso del juego es un documento con número de versión, para que
--     dos teléfonos no se pisen sin avisar.
--   * El historial es una tabla aparte: se agrega y se borra, no se edita.
--   * Fotos y audios van a un espacio privado, en una carpeta por persona.
-- =====================================================================

-- ---------- Perfil ----------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 40),
  created_at   timestamptz not null default now()
);

-- ---------- Progreso del juego ----------
create table if not exists public.game_saves (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 3000000),
  version    bigint not null default 1 check (version > 0),
  device_id  text check (char_length(device_id) <= 60),
  updated_at timestamptz not null default now()
);

-- ---------- Historial ----------
create table if not exists public.events (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  kind        text not null check (kind in ('proof', 'movement', 'memory', 'mood')),
  title       text not null check (char_length(title) <= 160),
  detail      jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object' and octet_length(detail::text) <= 60000),
  amount      numeric(14, 2),
  media_path  text,
  media_type  text check (char_length(media_type) <= 60),
  occurred_at timestamptz not null,
  created_at  timestamptz not null default now(),
  constraint events_media_in_own_folder check (media_path is null or media_path like user_id::text || '/%')
);
create index if not exists events_user_time_idx on public.events (user_id, occurred_at desc);
create index if not exists events_user_created_idx on public.events (user_id, created_at);

-- ---------- Seguridad por filas ----------
alter table public.profiles   enable row level security;
alter table public.game_saves enable row level security;
alter table public.events     enable row level security;

revoke all on public.profiles, public.game_saves, public.events from anon, authenticated;
grant select, update on public.profiles to authenticated;
grant select, insert, update on public.game_saves to authenticated;
grant select, insert, delete on public.events to authenticated;

drop policy if exists profiles_own_select on public.profiles;
create policy profiles_own_select on public.profiles for select to authenticated using (id = auth.uid());
drop policy if exists profiles_own_update on public.profiles;
create policy profiles_own_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists saves_own_select on public.game_saves;
create policy saves_own_select on public.game_saves for select to authenticated using (user_id = auth.uid());
drop policy if exists saves_own_insert on public.game_saves;
create policy saves_own_insert on public.game_saves for insert to authenticated with check (user_id = auth.uid());
drop policy if exists saves_own_update on public.game_saves;
create policy saves_own_update on public.game_saves for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists events_own_select on public.events;
create policy events_own_select on public.events for select to authenticated using (user_id = auth.uid());
drop policy if exists events_own_insert on public.events;
create policy events_own_insert on public.events for insert to authenticated with check (user_id = auth.uid());
drop policy if exists events_own_delete on public.events;
create policy events_own_delete on public.events for delete to authenticated using (user_id = auth.uid());

-- ---------- Guardar sin pisar otro teléfono ----------
-- p_base_version = versión que tenía este teléfono (0 si nunca guardó).
-- Si la nube avanzó mientras tanto, no escribe y devuelve conflict = true.
create or replace function public.save_game(p_data jsonb, p_base_version bigint, p_device text)
returns table (saved_version bigint, conflict boolean)
language plpgsql security invoker set search_path = ''
as $$
declare v_uid uuid := auth.uid(); v_new bigint;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if p_base_version = 0 then
    insert into public.game_saves (user_id, data, version, device_id)
    values (v_uid, p_data, 1, p_device)
    on conflict (user_id) do nothing
    returning version into v_new;
  else
    update public.game_saves s set data = p_data, version = s.version + 1, device_id = p_device, updated_at = now()
    where s.user_id = v_uid and s.version = p_base_version
    returning s.version into v_new;
  end if;
  if v_new is null then
    return query select coalesce((select g.version from public.game_saves g where g.user_id = v_uid), 0::bigint), true;
  else
    return query select v_new, false;
  end if;
end $$;
revoke all on function public.save_game(jsonb, bigint, text) from public, anon;
grant execute on function public.save_game(jsonb, bigint, text) to authenticated;

-- ---------- Borrar mi cuenta (arrastra progreso e historial) ----------
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  delete from auth.users where id = auth.uid();
end $$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- ---------- Perfil automático al registrarse ----------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end $$;
revoke all on function public.handle_new_user() from public, anon, authenticated;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- ---------- Fotos y audios (privados) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proofs', 'proofs', false, 8388608,
        array['image/jpeg', 'image/png', 'image/webp', 'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/aac', 'audio/wav'])
on conflict (id) do update set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists proofs_own_select on storage.objects;
create policy proofs_own_select on storage.objects for select to authenticated
  using (bucket_id = 'proofs' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists proofs_own_insert on storage.objects;
create policy proofs_own_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'proofs' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists proofs_own_update on storage.objects;
create policy proofs_own_update on storage.objects for update to authenticated
  using (bucket_id = 'proofs' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'proofs' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists proofs_own_delete on storage.objects;
create policy proofs_own_delete on storage.objects for delete to authenticated
  using (bucket_id = 'proofs' and (storage.foldername(name))[1] = auth.uid()::text);
