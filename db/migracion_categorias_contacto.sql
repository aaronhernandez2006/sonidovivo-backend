-- Migración para bases existentes: crea la tabla de mensajes de contacto, la de categorías, la llena con las que ya usan
-- los productos y enlaza productos.categoria con ella (renombrar una categoría actualiza sus
-- productos; no se puede borrar una categoría con productos). Idempotente.
-- Uso: psql "host=<endpoint> dbname=<base> user=<usuario> sslmode=require" -f db/migracion_categorias_contacto.sql

BEGIN;

CREATE TABLE IF NOT EXISTS public.categorias (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre    varchar(80) NOT NULL UNIQUE,
  creado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT categorias_nombre_check CHECK (nombre = btrim(nombre) AND length(nombre) > 0)
);

INSERT INTO public.categorias (nombre)
SELECT DISTINCT btrim(categoria) FROM public.productos
ON CONFLICT (nombre) DO NOTHING;

UPDATE public.productos SET categoria = btrim(categoria) WHERE categoria <> btrim(categoria);

ALTER TABLE public.productos DROP CONSTRAINT IF EXISTS productos_categoria_fkey;
ALTER TABLE public.productos
  ADD CONSTRAINT productos_categoria_fkey
  FOREIGN KEY (categoria) REFERENCES public.categorias (nombre)
  ON UPDATE CASCADE ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS public.mensajes_contacto (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nombre    varchar(120) NOT NULL,
  email     varchar(254) NOT NULL,
  asunto    varchar(150) NOT NULL,
  mensaje   text NOT NULL,
  creado_en timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mensajes_contacto_mensaje_check CHECK (length(mensaje) BETWEEN 10 AND 2000)
);

COMMIT;
