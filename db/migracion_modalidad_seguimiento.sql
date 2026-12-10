
BEGIN;

ALTER TABLE public.pedidos
  ADD COLUMN IF NOT EXISTS modalidad varchar(10) NOT NULL DEFAULT 'despacho',
  ADD COLUMN IF NOT EXISTS codigo_seguimiento varchar(60);

ALTER TABLE public.pedidos DROP CONSTRAINT IF EXISTS pedidos_modalidad_check;
ALTER TABLE public.pedidos
  ADD CONSTRAINT pedidos_modalidad_check CHECK (modalidad IN ('retiro', 'despacho'));

ALTER TABLE public.pedidos DROP CONSTRAINT IF EXISTS pedidos_seguimiento_check;
ALTER TABLE public.pedidos
  ADD CONSTRAINT pedidos_seguimiento_check
  CHECK (codigo_seguimiento IS NULL OR modalidad = 'despacho');

COMMIT;
