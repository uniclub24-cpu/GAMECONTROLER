-- =====================================================================
--  아이 그림 살리기 (kd_) — Supabase SQL
--  Supabase 대시보드 → SQL Editor → 이 파일 전체를 붙여넣고 Run.
--  여러 번 실행해도 안전합니다 (있으면 건너뛰거나 새로 고칩니다).
--
--  기존 게임 표·함수(xmas_*)는 건드리지 않습니다. 새로 만드는 것은 모두 kd_ 로 시작합니다.
--
--  흐름
--   - 부모 폰(QR 페이지)  → kd_upload(QR 토큰, 테이블, 이름, PNG)
--   - 주문 태블릿 앱       → kd_poll(매장 코드, 테이블)  3초마다: 지금 우리 테이블에 와 있는 캐릭터 목록
--                          → kd_img(매장 코드, 그림 id)   처음 보는 캐릭터의 그림 받기
--   - 관제(로그인 필요)     → kd_admin_setup / kd_admin_list / kd_admin_delete / kd_admin_reset
--
--  QR 토큰을 매장 코드와 따로 두는 이유: QR은 손님에게 보이므로, 쿠폰 등 다른 기능에
--  쓰이는 매장 코드가 새어 나가지 않게 하기 위함입니다.
-- =====================================================================

create table if not exists public.kd_stores (
  store_key     text primary key,                 -- 기존 매장 코드 (PELI_STORE_KEY 와 같은 값)
  qr_token      text unique not null default md5(random()::text || clock_timestamp()::text),
  tables        int  not null default 10,         -- 테이블 수 (1..tables)
  home_min      int  not null default 3,          -- 그린 아이 테이블에 머무는 시간(분)
  visit_min     int  not null default 2,          -- 다른 테이블에 놀러 가 있는 시간(분)
  life_min      int  not null default 30,         -- 그림이 사라지기까지(분)
  max_per_table int  not null default 3,          -- 한 테이블에서 동시에 올릴 수 있는 그림 수
  enabled       boolean not null default true,
  created_at    timestamptz not null default now()
);

create table if not exists public.kd_drawings (
  id          bigserial primary key,
  store_key   text not null references public.kd_stores(store_key) on delete cascade,
  home        int  not null,
  name        text not null default '',
  png         text not null,                      -- data:image/png;base64,...
  created_at  timestamptz not null default now()
);
create index if not exists kd_drawings_store_idx on public.kd_drawings(store_key, created_at);

create table if not exists public.kd_presence (   -- 어떤 테이블 태블릿이 켜져 있는지 (놀러 갈 곳 고르기용)
  store_key  text not null,
  tablet     int  not null,
  last_seen  timestamptz not null default now(),
  primary key (store_key, tablet)
);

-- 표는 함수로만 접근 (직접 읽기/쓰기 막기)
alter table public.kd_stores   enable row level security;
alter table public.kd_drawings enable row level security;
alter table public.kd_presence enable row level security;
revoke all on public.kd_stores, public.kd_drawings, public.kd_presence from anon, authenticated;

-- ---------------------------------------------------------------------
-- 내부: 그림 하나가 "지금" 어느 테이블에 있는지 계산
--   home_min 동안 집 → visit_min 동안 다른 테이블 → 집 → ... 반복
--   놀러 갈 테이블은 최근 90초 안에 켜져 있던 태블릿 중에서 (그림 id, 회차)로 정해진 하나.
--   모든 태블릿이 같은 계산을 하므로 서로 말이 맞는다.
-- ---------------------------------------------------------------------
create or replace function public.kd__where(p_store text, p_id bigint, p_home int, p_created timestamptz,
                                            p_home_min int, p_visit_min int)
returns int language plpgsql stable security definer set search_path = public as $$
declare
  cyc  numeric := (p_home_min + p_visit_min) * 60;
  age  numeric := extract(epoch from (now() - p_created));
  k    int;
  n    int;
  pick int;
begin
  if cyc <= 0 or mod(age, cyc) < p_home_min * 60 then return p_home; end if;
  k := floor(age / cyc);
  select count(*) into n from kd_presence
   where store_key = p_store and tablet <> p_home and last_seen > now() - interval '90 seconds';
  if n = 0 then return p_home; end if;
  select tablet into pick from kd_presence
   where store_key = p_store and tablet <> p_home and last_seen > now() - interval '90 seconds'
   order by tablet
   offset (abs(hashtext(p_id::text || ':' || k)) % n) limit 1;
  return coalesce(pick, p_home);
end $$;

-- ---------------------------------------------------------------------
-- 부모 폰: 그림 올리기
-- ---------------------------------------------------------------------
create or replace function public.kd_upload(p_qr text, p_table int, p_name text, p_png text)
returns json language plpgsql volatile security definer set search_path = public as $$
declare s kd_stores; new_id bigint; n int;
begin
  select * into s from kd_stores where qr_token = p_qr and enabled;
  if s.store_key is null then raise exception 'QR 코드가 올바르지 않아요'; end if;
  if p_table is null or p_table < 1 or p_table > s.tables then raise exception '테이블 번호가 올바르지 않아요'; end if;
  if p_png is null or left(p_png, 22) <> 'data:image/png;base64,' then raise exception '그림 형식이 올바르지 않아요'; end if;
  if length(p_png) > 1200000 then raise exception '그림이 너무 커요'; end if;

  -- 오래된 그림 정리
  delete from kd_drawings where store_key = s.store_key and created_at < now() - make_interval(mins => s.life_min);

  -- 같은 테이블에 이미 꽉 찼으면 가장 오래된 것부터 내린다 (새 그림이 바로 보이게)
  select count(*) into n from kd_drawings where store_key = s.store_key and home = p_table;
  if n >= s.max_per_table then
    delete from kd_drawings where id in (
      select id from kd_drawings where store_key = s.store_key and home = p_table
      order by created_at asc limit (n - s.max_per_table + 1));
  end if;
  -- 매장 전체 한도 (장난 업로드 방지)
  select count(*) into n from kd_drawings where store_key = s.store_key;
  if n >= s.tables * s.max_per_table then raise exception '지금은 그림이 너무 많아요. 잠시 뒤에 다시 올려 주세요'; end if;

  insert into kd_drawings(store_key, home, name, png)
  values (s.store_key, p_table, left(coalesce(trim(p_name), ''), 10), p_png)
  returning id into new_id;
  return json_build_object('ok', true, 'id', new_id, 'table', p_table, 'life_min', s.life_min);
end $$;

-- QR 페이지가 테이블 수 등을 알기 위한 정보
create or replace function public.kd_qr_info(p_qr text)
returns json language sql stable security definer set search_path = public as $$
  select json_build_object('tables', tables, 'life_min', life_min) from kd_stores where qr_token = p_qr and enabled;
$$;

-- ---------------------------------------------------------------------
-- 주문 태블릿: 우리 테이블에 지금 와 있는 캐릭터
-- ---------------------------------------------------------------------
create or replace function public.kd_poll(p_key text, p_table int)
returns json language plpgsql volatile security definer set search_path = public as $$
declare s kd_stores; res json;
begin
  select * into s from kd_stores where store_key = p_key;
  if s.store_key is null or not s.enabled then
    return json_build_object('enabled', false, 'characters', '[]'::json, 'server_time', now());
  end if;
  insert into kd_presence(store_key, tablet, last_seen) values (p_key, p_table, now())
  on conflict (store_key, tablet) do update set last_seen = excluded.last_seen;

  select coalesce(json_agg(json_build_object(
           'id', d.id, 'name', d.name, 'home', d.home, 'visiting', w.at <> d.home,
           'expires_at', d.created_at + make_interval(mins => s.life_min)) order by d.created_at), '[]'::json)
    into res
    from kd_drawings d
    cross join lateral (select kd__where(p_key, d.id, d.home, d.created_at, s.home_min, s.visit_min) as at) w
   where d.store_key = p_key
     and d.created_at > now() - make_interval(mins => s.life_min)
     and w.at = p_table;
  return json_build_object('enabled', true, 'characters', res, 'server_time', now());
end $$;

create or replace function public.kd_img(p_key text, p_id bigint)
returns text language sql stable security definer set search_path = public as $$
  select d.png from kd_drawings d join kd_stores s on s.store_key = d.store_key
   where d.store_key = p_key and d.id = p_id and d.created_at > now() - make_interval(mins => s.life_min);
$$;

-- ---------------------------------------------------------------------
-- 관제 (로그인한 관리자만)
-- ---------------------------------------------------------------------
create or replace function public.kd__admin() returns void language plpgsql stable as $$
begin
  if auth.uid() is null then raise exception '로그인이 필요해요'; end if;
end $$;

-- 매장 등록/설정 → QR 토큰 돌려줌
create or replace function public.kd_admin_setup(p_key text, p_tables int default null, p_life_min int default null,
                                                 p_enabled boolean default null, p_new_qr boolean default false)
returns json language plpgsql volatile security definer set search_path = public as $$
declare s kd_stores;
begin
  perform kd__admin();
  if coalesce(trim(p_key), '') = '' then raise exception '매장 코드를 넣어 주세요'; end if;
  insert into kd_stores(store_key) values (trim(p_key)) on conflict (store_key) do nothing;
  update kd_stores set
     tables   = case when p_tables is null then tables else greatest(1, least(p_tables, 200)) end,
     life_min = case when p_life_min is null then life_min else greatest(1, least(p_life_min, 24*60)) end,
     enabled  = coalesce(p_enabled, enabled),
     qr_token = case when p_new_qr then md5(random()::text || clock_timestamp()::text) else qr_token end
   where store_key = trim(p_key)
  returning * into s;
  return json_build_object('store_key', s.store_key, 'qr_token', s.qr_token, 'tables', s.tables,
                           'life_min', s.life_min, 'enabled', s.enabled, 'home_min', s.home_min, 'visit_min', s.visit_min);
end $$;

create or replace function public.kd_admin_list(p_key text)
returns json language plpgsql stable security definer set search_path = public as $$
declare s kd_stores; res json;
begin
  perform kd__admin();
  select * into s from kd_stores where store_key = p_key;
  if s.store_key is null then return '[]'::json; end if;
  select coalesce(json_agg(json_build_object(
           'id', d.id, 'name', d.name, 'home', d.home, 'png', d.png, 'created_at', d.created_at,
           'at', kd__where(p_key, d.id, d.home, d.created_at, s.home_min, s.visit_min)) order by d.created_at desc), '[]'::json)
    into res from kd_drawings d
   where d.store_key = p_key and d.created_at > now() - make_interval(mins => s.life_min);
  return res;
end $$;

create or replace function public.kd_admin_delete(p_key text, p_id bigint)
returns json language plpgsql volatile security definer set search_path = public as $$
begin
  perform kd__admin();
  delete from kd_drawings where store_key = p_key and id = p_id;
  return json_build_object('ok', true);
end $$;

-- 전체 리셋: 이 매장의 모든 그림을 즉시 삭제
create or replace function public.kd_admin_reset(p_key text)
returns json language plpgsql volatile security definer set search_path = public as $$
declare n int;
begin
  perform kd__admin();
  delete from kd_drawings where store_key = p_key;
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'deleted', n);
end $$;

-- 실행 권한
revoke all on function public.kd__where(text, bigint, int, timestamptz, int, int) from public, anon, authenticated;
revoke all on function public.kd__admin() from public, anon;
grant execute on function public.kd_upload(text, int, text, text)  to anon, authenticated;
grant execute on function public.kd_qr_info(text)                  to anon, authenticated;
grant execute on function public.kd_poll(text, int)                to anon, authenticated;
grant execute on function public.kd_img(text, bigint)              to anon, authenticated;
grant execute on function public.kd_admin_setup(text, int, int, boolean, boolean) to authenticated;
grant execute on function public.kd_admin_list(text)               to authenticated;
grant execute on function public.kd_admin_delete(text, bigint)     to authenticated;
grant execute on function public.kd_admin_reset(text)              to authenticated;
revoke execute on function public.kd_admin_setup(text, int, int, boolean, boolean) from anon, public;
revoke execute on function public.kd_admin_list(text)              from anon, public;
revoke execute on function public.kd_admin_delete(text, bigint)    from anon, public;
revoke execute on function public.kd_admin_reset(text)             from anon, public;

notify pgrst, 'reload schema';
