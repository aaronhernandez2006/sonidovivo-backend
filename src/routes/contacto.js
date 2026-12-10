import { Router } from 'express';
import { pool } from '../config/db.js';

const router = Router();

// Formulario de contacto del sitio (público). Guarda el mensaje en PostgreSQL para que el equipo lo revise.
router.post('/', async (req, res) => {
  const cuerpo = req.body ?? {};
  const nombre = String(cuerpo.nombre ?? '').trim();
  const email = String(cuerpo.email ?? '').trim().toLowerCase();
  const asunto = String(cuerpo.asunto ?? '').trim();
  const mensaje = String(cuerpo.mensaje ?? '').trim();

  if (
    nombre.length < 1 || nombre.length > 120 ||
    email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    asunto.length < 1 || asunto.length > 150 ||
    mensaje.length < 10 || mensaje.length > 2000
  ) {
    return res.status(400).json({ error: 'Revisa los datos: nombre, correo válido, asunto y un mensaje de 10 a 2000 caracteres' });
  }

  try {
    const resultado = await pool.query(
      `INSERT INTO public.mensajes_contacto (nombre, email, asunto, mensaje)
       VALUES ($1, $2, $3, $4)
       RETURNING id, creado_en`,
      [nombre, email, asunto, mensaje],
    );
    return res.status(201).json({ mensaje: resultado.rows[0] });
  } catch (error) {
    console.error('Error al guardar mensaje de contacto:', error.message);
    return res.status(500).json({ error: 'No se pudo enviar el mensaje' });
  }
});

export default router;
