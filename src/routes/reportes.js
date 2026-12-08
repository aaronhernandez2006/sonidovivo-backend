import { Router } from 'express';
import { pool } from '../config/db.js';
import { autenticar, exigirRol } from './auth.js';

const router = Router();
const ZONA = 'America/Santiago';
const MAX_DIAS = 366;

function fechaValida(texto) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return null;
  const fecha = new Date(`${texto}T00:00:00Z`);
  return Number.isNaN(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== texto ? null : fecha;
}

function aTexto(fecha) {
  return fecha.toISOString().slice(0, 10);
}

// Reporte de ventas por período (días en hora de Chile). Solo administrador.
// Sin parámetros: últimos 30 días.
router.get('/ventas', autenticar, exigirRol('admin'), async (req, res) => {
  const hoy = new Date();
  const hasta = req.query.hasta ? fechaValida(String(req.query.hasta)) : new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate()));
  const desde = req.query.desde ? fechaValida(String(req.query.desde)) : (hasta ? new Date(hasta.getTime() - 29 * 86400000) : null);

  if (!desde || !hasta) {
    return res.status(400).json({ error: 'Las fechas deben tener el formato AAAA-MM-DD' });
  }

  if (desde > hasta) {
    return res.status(400).json({ error: 'La fecha inicial no puede ser posterior a la final' });
  }

  if ((hasta - desde) / 86400000 + 1 > MAX_DIAS) {
    return res.status(400).json({ error: `El período no puede superar ${MAX_DIAS} días` });
  }

  const parametros = [aTexto(desde), aTexto(hasta)];
  const filtro = `(p.fecha AT TIME ZONE '${ZONA}')::date BETWEEN $1::date AND $2::date`;

  try {
    const [resumen, porDia, porEstado, top] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS pedidos,
                COALESCE(SUM(p.total_clp), 0)::bigint AS total_clp,
                COALESCE((SELECT SUM(d.cantidad)
                          FROM public.detalle_pedido d
                          JOIN public.pedidos q ON q.id = d.pedido_id
                          WHERE (q.fecha AT TIME ZONE '${ZONA}')::date BETWEEN $1::date AND $2::date), 0)::int AS unidades
         FROM public.pedidos p
         WHERE ${filtro}`,
        parametros,
      ),
      pool.query(
        `SELECT to_char((p.fecha AT TIME ZONE '${ZONA}')::date, 'YYYY-MM-DD') AS fecha,
                COUNT(*)::int AS pedidos,
                SUM(p.total_clp)::bigint AS total_clp
         FROM public.pedidos p
         WHERE ${filtro}
         GROUP BY 1
         ORDER BY 1`,
        parametros,
      ),
      pool.query(
        `SELECT p.estado, COUNT(*)::int AS pedidos, SUM(p.total_clp)::bigint AS total_clp
         FROM public.pedidos p
         WHERE ${filtro}
         GROUP BY p.estado
         ORDER BY p.estado`,
        parametros,
      ),
      pool.query(
        `SELECT d.producto_codigo AS codigo,
                MAX(d.nombre_producto) AS nombre,
                SUM(d.cantidad)::int AS unidades,
                SUM(d.subtotal_clp)::bigint AS total_clp
         FROM public.detalle_pedido d
         JOIN public.pedidos p ON p.id = d.pedido_id
         WHERE ${filtro}
         GROUP BY d.producto_codigo
         ORDER BY unidades DESC, total_clp DESC
         LIMIT 5`,
        parametros,
      ),
    ]);

    const base = resumen.rows[0];
    const totalClp = Number(base.total_clp);

    return res.json({
      desde: parametros[0],
      hasta: parametros[1],
      resumen: {
        pedidos: base.pedidos,
        unidades: base.unidades,
        total_clp: totalClp,
        ticket_promedio_clp: base.pedidos > 0 ? Math.round(totalClp / base.pedidos) : 0,
      },
      por_dia: porDia.rows.map((fila) => ({ ...fila, total_clp: Number(fila.total_clp) })),
      por_estado: porEstado.rows.map((fila) => ({ ...fila, total_clp: Number(fila.total_clp) })),
      top_productos: top.rows.map((fila) => ({ ...fila, total_clp: Number(fila.total_clp) })),
    });
  } catch (error) {
    console.error('Error al generar el reporte de ventas:', error.message);
    return res.status(500).json({ error: 'No se pudo generar el reporte' });
  }
});

export default router;
