-- =====================================================================
-- 031 — TOLERANSI KETERLAMBATAN (JUMLAH KALI) UNTUK DENDA SLIP GAJI
--
-- late_grace_count = berapa kali telat dalam SATU periode slip (cut-off)
-- yang masih dibebaskan dari denda. Telat ke-(N+1) dan seterusnya didenda
-- sesuai tier Master Denda.
-- Contoh late_grace_count = 2: telat ke-1 dan ke-2 tanpa denda, telat ke-3
-- dst kena denda. Default 0 = perilaku lama (semua telat langsung didenda).
-- "Telat" di sini = hari yang masuk salah satu tier denda terlambat.
--
-- Pengecualian: telat LEBIH LAMA dari batas di bawah tidak mendapat toleransi
-- (selalu didenda, dan tidak memakai jatah toleransi):
--   late_grace_limit_weekday   (menit, default 120 = 2 jam) untuk Senin-Jumat
--   late_grace_limit_saturday  (menit, default 60  = 1 jam) untuk Sabtu
-- Periode slip yang sudah difinalisasi memakai snapshot, tidak berubah.
-- Aman dijalankan ulang.
-- =====================================================================

begin;

alter table public.payroll_settings
  add column if not exists late_grace_count integer not null default 0
  check (late_grace_count between 0 and 31);

comment on column public.payroll_settings.late_grace_count is
  'Toleransi jumlah keterlambatan per periode slip: telat ke-1..N tidak didenda, ke-(N+1) dst didenda.';

alter table public.payroll_settings
  add column if not exists late_grace_limit_weekday integer not null default 120
  check (late_grace_limit_weekday between 0 and 1440);
alter table public.payroll_settings
  add column if not exists late_grace_limit_saturday integer not null default 60
  check (late_grace_limit_saturday between 0 and 1440);

-- Versi sebelumnya (toleransi menit) dibatalkan; hapus kalau sempat dijalankan.
alter table public.payroll_settings drop column if exists late_grace_minutes;

commit;
