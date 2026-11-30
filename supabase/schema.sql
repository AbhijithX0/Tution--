create extension if not exists pgcrypto;

create table if not exists public.teachers (
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null default 'Teacher',
  email text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  student_name text not null,
  grade text not null default '',
  curriculum text not null default '',
  subjects text not null default '',
  hourly_rate numeric(10, 2) not null check (hourly_rate > 0),
  parent_name text not null default '',
  contact_number text not null default '',
  joining_date date not null default current_date,
  status text not null default 'Active' check (status in ('Active', 'Inactive')),
  notes text not null default '',
  color text not null default '#7367f0',
  created_at timestamptz not null default now(),
  unique (id, teacher_id)
);

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  student_id uuid not null,
  class_date date not null,
  start_time time not null,
  end_time time not null,
  duration_minutes integer not null check (duration_minutes > 0),
  subject text not null default '',
  topics_covered text not null default '',
  homework text not null default '',
  remarks text not null default '',
  hourly_rate numeric(10, 2) not null check (hourly_rate > 0),
  earnings numeric(12, 2) generated always as (
    case when status = 'Completed' then duration_minutes::numeric / 60 * hourly_rate else 0 end
  ) stored,
  status text not null default 'Completed' check (status in ('Completed', 'Scheduled', 'Cancelled')),
  created_at timestamptz not null default now(),
  foreign key (student_id, teacher_id) references public.students (id, teacher_id) on delete cascade,
  check (end_time > start_time)
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers (id) on delete cascade,
  student_id uuid not null,
  payment_date date not null default current_date,
  amount numeric(12, 2) not null check (amount > 0),
  payment_method text not null default 'UPI' check (payment_method in ('Cash', 'UPI', 'Bank Transfer', 'Other')),
  reference text not null default '',
  notes text not null default '',
  created_at timestamptz not null default now(),
  foreign key (student_id, teacher_id) references public.students (id, teacher_id) on delete cascade
);

create index if not exists students_teacher_id_idx on public.students (teacher_id);
create index if not exists classes_teacher_date_idx on public.classes (teacher_id, class_date desc);
create index if not exists classes_student_idx on public.classes (student_id);
create unique index if not exists classes_no_duplicate_active_slot_idx
  on public.classes (teacher_id, student_id, class_date, start_time)
  where status <> 'Cancelled';
create index if not exists payments_teacher_date_idx on public.payments (teacher_id, payment_date desc);
create index if not exists payments_student_idx on public.payments (student_id);

alter table public.teachers enable row level security;
alter table public.students enable row level security;
alter table public.classes enable row level security;
alter table public.payments enable row level security;

drop policy if exists "Teachers can read and update their own profile" on public.teachers;
create policy "Teachers can read and update their own profile"
  on public.teachers for all
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "Teachers can manage their own students" on public.students;
create policy "Teachers can manage their own students"
  on public.students for all
  using (teacher_id = (select auth.uid()))
  with check (teacher_id = (select auth.uid()));

drop policy if exists "Teachers can manage their own classes" on public.classes;
create policy "Teachers can manage their own classes"
  on public.classes for all
  using (teacher_id = (select auth.uid()))
  with check (teacher_id = (select auth.uid()));

drop policy if exists "Teachers can manage their own payments" on public.payments;
create policy "Teachers can manage their own payments"
  on public.payments for all
  using (teacher_id = (select auth.uid()))
  with check (teacher_id = (select auth.uid()));

grant select, insert, update, delete on public.teachers to authenticated;
grant select, insert, update, delete on public.students to authenticated;
grant select, insert, update, delete on public.classes to authenticated;
grant select, insert, update, delete on public.payments to authenticated;

create or replace function public.create_teacher_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.teachers (id, name, email)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'name', ''), 'Teacher'),
    new.email
  )
  on conflict (id) do update
  set email = excluded.email;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_tutorlog on auth.users;
create trigger on_auth_user_created_tutorlog
  after insert on auth.users
  for each row execute procedure public.create_teacher_profile();
