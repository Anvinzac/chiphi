-- Per-ingredient emoji for Đặt sỉ crates (editable in admin).
alter table public.order_ingredients
  add column if not exists emoji text;

comment on column public.order_ingredients.emoji is
  'Optional display emoji for stall crates; null falls back to aisle/default.';
