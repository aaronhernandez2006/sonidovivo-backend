import { Router } from 'express';
import { pool } from '../config/db.js';
import { autenticar, exigirRol } from './auth.js';

const router = Router();

function leerNombre(cuerpo) {
  const nombre = String(cuerpo?.nombre ?? '').trim();
  return nombre.length >= 1 && nombre.length <= 80 ? nombre : null;
}

function leerId(texto) {
  return /^\d{1,18}$/.test(String(texto)) ? String(texto) : null;
}

// Lista pública de categorías con la cantidad de productos activos de cada una.
router.get('/', async (_req, res) => {
  try {
    const resultado = await pool.query(
      `SELECT c.id, c.nombre,
              COUNT(p.codigo) FILTER (WHERE p.activo)::int AS productos
       FROM public.categorias c
       LEFT JOIN public.productos p ON p.categoria = c.nombre
       GROUP BY c.id, c.nombre
       ORDER BY c.nombre`,
    );
    return res.json({ categorias: resultado.rows });
  } catch (error) {
    console.error('Error al listar categorías:', error.message);
    return res.status(500).json({ error: 'No se pudieron obtener las categorías' });
  }
});

router.post('/', autenticar, exigirRol('admin'), async (req, res) => {
  const nombre = leerNombre(req.body);
  if (!nombre) return res.status(400).json({ error: 'El nombre debe tener entre 1 y 80 caracteres' });

  try {
    const resultado = await pool.query(
      'INSERT INTO public.categorias (nombre) VALUES ($1) RETURNING id, nombre',
      [nombre],
    );
    return res.status(201).json({ categoria: { ...resultado.rows[0], productos: 0 } });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Ya existe una categoría con ese nombre' });
    console.error('Error al crear categoría:', error.message);
    return res.status(500).json({ error: 'No se pudo crear la categoría' });
  }
});

// Renombrar: la clave foránea ON UPDATE CASCADE actualiza también los productos.
router.patch('/:id', autenticar, exigirRol('admin'), async (req, res) => {
  const id = leerId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Identificador inválido' });

  const nombre = leerNombre(req.body);
  if (!nombre) return res.status(400).json({ error: 'El nombre debe tener entre 1 y 80 caracteres' });

  try {
    const resultado = await pool.query(
      'UPDATE public.categorias SET nombre = $1 WHERE id = $2 RETURNING id, nombre',
      [nombre, id],
    );
    if (resultado.rowCount === 0) return res.status(404).json({ error: 'Categoría no encontrada' });
    return res.json({ categoria: resultado.rows[0] });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'Ya existe una categoría con ese nombre' });
    console.error('Error al renombrar categoría:', error.message);
    return res.status(500).json({ error: 'No se pudo actualizar la categoría' });
  }
});

// Eliminar: se rechaza si algún producto (activo o retirado) todavía la usa.
router.delete('/:id', autenticar, exigirRol('admin'), async (req, res) => {
  const id = leerId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Identificador inválido' });

  try {
    const resultado = await pool.query(
      'DELETE FROM public.categorias WHERE id = $1 RETURNING id, nombre',
      [id],
    );
    if (resultado.rowCount === 0) return res.status(404).json({ error: 'Categoría no encontrada' });
    return res.json({ categoria: resultado.rows[0] });
  } catch (error) {
    if (error.code === '23503') {
      return res.status(409).json({ error: 'La categoría tiene productos asociados; muévelos antes de eliminarla' });
    }
    console.error('Error al eliminar categoría:', error.message);
    return res.status(500).json({ error: 'No se pudo eliminar la categoría' });
  }
});

export default router;
