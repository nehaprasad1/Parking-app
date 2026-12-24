// Money is stored in paise (whole numbers) so bills never pick up rounding errors.
export const schema = `
create table if not exists users (
  id serial primary key, username text not null unique, name text not null, email text not null unique,
  pass_hash text not null, is_admin boolean not null default false, created_at timestamptz not null default now());
create table if not exists logins (
  token_hash text primary key, user_id int not null references users on delete cascade, expires_at timestamptz not null);
create table if not exists attempts (key text not null, at timestamptz not null default now());
create index if not exists attempts_key on attempts (key, at);
create table if not exists lots (
  id serial primary key, name text not null, address text not null, city text not null,
  lat double precision not null, lng double precision not null,
  rate_paise int not null check (rate_paise >= 0), day_cap_paise int check (day_cap_paise > 0),
  grace_min int not null default 10, lost_fee_paise int not null default 20000,
  spot_camera boolean not null default false, sim_now timestamptz, active boolean not null default true);
create table if not exists spots (
  id serial primary key, lot_id int not null references lots, code text not null, ord int not null,
  occupied boolean not null default false, active boolean not null default true, unique (lot_id, code));
create table if not exists vehicles (
  id serial primary key, user_id int not null references users on delete cascade, plate text not null,
  verified boolean not null default false, unique (user_id, plate));
create unique index if not exists one_owner on vehicles (plate) where verified;
create table if not exists passes (
  id serial primary key, vehicle_id int not null references vehicles on delete cascade,
  starts_at timestamptz not null, ends_at timestamptz not null);
create table if not exists parkings (
  id serial primary key, lot_id int not null references lots, spot_id int references spots,
  plate text not null, user_id int references users on delete set null, vehicle_id int references vehicles on delete set null,
  status text not null check (status in ('reserved','active','done','cancelled','expired')),
  hold_until timestamptz, entered_at timestamptz, exited_at timestamptz, parked boolean not null default false,
  rate_paise int not null, day_cap_paise int, grace_min int not null,
  paid_paise int not null default 0, exit_by timestamptz, waiting_at timestamptz,
  created_at timestamptz not null default now());
create unique index if not exists one_car_per_spot on parkings (spot_id) where status in ('reserved','active');
create unique index if not exists one_visit_per_plate on parkings (lot_id, plate) where status in ('reserved','active');
create index if not exists parkings_user on parkings (user_id);
create table if not exists payments (
  id text primary key, kind text not null check (kind in ('parking','pass')),
  parking_id int references parkings, vehicle_id int references vehicles on delete set null,
  amount_paise int not null check (amount_paise > 0), method text, status text not null default 'created' check (status in ('created','paid')),
  order_id text unique, reference text, created_at timestamptz not null default now(), paid_at timestamptz);
create table if not exists events (
  id text primary key, lot_id int not null references lots, kind text not null, plate text not null, confidence real,
  source text not null, at timestamptz not null, result text not null, message text not null,
  review boolean not null default false);
create index if not exists events_lot on events (lot_id, at desc);
create table if not exists settings (key text primary key, value text not null);
insert into settings values ('pass_price_paise', '150000') on conflict do nothing;
`;
