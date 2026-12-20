# Dos-Be · Gestión comercial

App web de la distribuidora Dos-Be: stock, clientes, pedidos, remitos, cuenta corriente, cobros y comisiones.

- Página: GitHub Pages (`index.html`, `app.js`, `db.js`, `config.js`, `logo.js`).
- Datos y usuarios: Supabase (proyecto `dos-be`). Los permisos se controlan en la base (RLS) y en funciones transaccionales (`confirm_order`, `void_order`, `add_entry`, `adjust_stock`, `update_product`, `account_summary`).
- Usuarios: los crea la dueña desde la pestaña Usuarios (función `admin-users`).

`config.js` contiene la clave *publishable* de Supabase, que está pensada para ir en el navegador.
