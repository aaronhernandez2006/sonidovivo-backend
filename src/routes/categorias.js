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

// Categoría donde quedan los productos retirados cuando se elimina su categoría original.
const CATEGORIA_RETIRADOS = 'Sin categoría';

// Eliminar: se rechaza si hay productos ACTIVOS en la categoría. Los productos ya retirados
// (borrado lógico) no bloquean: pasan a «Sin categoría» para conservar su historial.
router.delete('/:id', autenticar, exigirRol('admin'), async (req, res) => {
  const id = leerId(req.params.id);
  if (!id) return res.status(400).json({ error: 'Identificador inválido' });

  let cliente;
  try {
    cliente = await pool.connect();
    await cliente.query('BEGIN');

    const categoria = await cliente.query(
      'SELECT id, nombre FROM public.categorias WHERE id = $1 FOR UPDATE',
      [id],
    );

    if (categoria.rowCount === 0) {
      await cliente.query('ROLLBACK');
      return res.status(404).json({ error: 'Categoría no encontrada' });
    }

    const { nombre } = categoria.rows[0];
    const uso = await cliente.query(
      `SELECT COUNT(*) FILTER (WHERE activo)::int AS activos, COUNT(*)::int AS total
       FROM public.productos
       WHERE categoria = $1`,
      [nombre],
    );
    const { activos, total } = uso.rows[0];

    if (activos > 0) {
      await cliente.query('ROLLBACK');
      return res.status(409).json({
        error: `La categoría tiene ${activos} producto(s) activo(s); muévelos antes de eliminarla`,
      });
    }

    if (total > 0) {
      if (nombre === CATEGORIA_RETIRADOS) {
        await cliente.query('ROLLBACK');
        return res.status(409).json({ error: 'Esta categoría guarda productos retirados y no se puede eliminar' });
      }

      await cliente.query(
        'INSERT INTO public.categorias (nombre) VALUES ($1) ON CONFLICT (nombre) DO NOTHING',
        [CATEGORIA_RETIRADOS],
      );
      await cliente.query(
        'UPDATE public.productos SET categoria = $1 WHERE categoria = $2 AND NOT activo',
        [CATEGORIA_RETIRADOS, nombre],
      );
    }

    const borrada = await cliente.query(
      'DELETE FROM public.categorias WHERE id = $1 RETURNING id, nombre',
      [id],
    );

    await cliente.query('COMMIT');
    return res.json({ categoria: borrada.rows[0] });
  } catch (error) {
    if (cliente) await cliente.query('ROLLBACK').catch(() => {});
    // 23503 = foreign_key_violation; 23001 = restrict_violation (alguien creó un producto justo ahora)
    if (error.code === '23503' || error.code === '23001') {
      return res.status(409).json({ error: 'La categoría tiene productos asociados; muévelos antes de eliminarla' });
    }
    console.error('Error al eliminar categoría:', error.message);
    return res.status(500).json({ error: 'No se pudo eliminar la categoría' });
  } finally {
    cliente?.release();
  }
});

export default router;