# Oficina Virtual Dos-Be

Pantalla solo para la dueña (`#oficina`). Tres agentes con reglas fijas (sin IA, gratis), calculados en Supabase:

| Agente | Función SQL | Lee |
|---|---|---|
| Encargado de Depósito | `office_agent_stock` | productos, pedidos confirmados, ingresos |
| Analista de Clientes | `office_agent_clients` | clientes, pedidos confirmados, cobros (saldo FIFO) |
| Ejecutivo Comercial | `office_agent_commercial` | **solo** los dos informes anteriores |

- `office_run_now()` corre los tres (botón "Que trabajen ahora"); `office_run_internal('automatico')` lo usa la ejecución diaria (`pg_cron`, job `dosbe-oficina`, se configura con `office_set_auto`).
- `office_decide(id, 'aprobar'|'rechazar'|'cambios', comentario, cambios)` y `office_mark_applied` dejan todo en `office_log`.
- Tablas: `office_settings`, `office_reports`, `office_proposals`, `office_log` (RLS: solo rol `dueno`).
- Ningún agente modifica stock, precios, pedidos ni clientes. Las promos aprobadas aparecen como botón "Usar promo aprobada" al confirmar un pedido del cliente.

Quitar la oficina sin tocar el resto: borrar la pestaña en `index.html`, `office3d.js` y el bloque OFICINA de `app.js`; en la base, `drop table office_log, office_proposals, office_reports, office_settings` y las funciones `office_*`.
