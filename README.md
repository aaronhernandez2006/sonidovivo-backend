# AudioMax / Sonido Vivo — Backend

Backend REST para el proyecto académico **Sonido Vivo (AudioMax)** de DSY1104, Desarrollo Fullstack II, 2026. El alcance cubre catálogo, cuentas con tres roles (`cliente`, `vendedor`, `admin`), autenticación JWT, compras con control transaccional de stock, historial y detalle de pedidos, y herramientas administrativas de productos, inventario, pedidos, usuarios, categorías gestionables, retiro en tienda o despacho con código de seguimiento, stock crítico, reportes de ventas y un formulario de contacto.

**Equipo:** Los Androides — Cristóbal Aguilera, Franco Fuentealba Arce y Aaron Hernández.
**Sección:** 005D
**Frontend:** [FullstackReact](https://github.com/FrancoFuentealba/FullstackReact).
**Repositorio backend:** [sonidovivo-backend](https://github.com/aaronhernandez2006/sonidovivo-backend).
**Documentos (ERS, ERD, manual de usuario, cobertura del testing)** [carpeta Drive](https://drive.google.com/drive/folders/1_5g77gu0gb3D_mR7W476sDRTItrswFoy?usp=drive_link)

## Arquitectura y decisiones

Se eligió **Node.js con Express** para reutilizar JavaScript en cliente y servidor y conservar una API REST pequeña que pueda integrarse con el frontend React existente. El backend se ejecuta como proceso persistente en una instancia **AWS EC2**. La persistencia se aloja en **PostgreSQL administrado por AWS RDS**; no se usa memoria del proceso ni almacenamiento del navegador para representar el estado persistente del catálogo, usuarios y pedidos.

`src/server.js` configura Express, Helmet, CORS, JSON, documentación y montaje de rutas. Los módulos `src/routes/` reciben HTTP, validan la entrada, consultan servicios de datos y forman las respuestas. `src/config/db.js` administra el pool de PostgreSQL. `src/routes/auth.js` centraliza registro, emisión/verificación JWT y autorización por rol; `src/routes/pedidos.js` implementa compra e historial; `src/routes/productos.js` implementa catálogo y CRUD. La lógica de la compra y la actualización de inventario se ejecutan en una transacción SQL.

### Modelo de datos

Además de esas cuatro entidades, el modelo incluye `categorias` (nombre único; `productos.categoria` la referencia con `ON UPDATE CASCADE ON DELETE RESTRICT`) y `mensajes_contacto` (mensajes del formulario público). La tabla `pedidos` guarda la `modalidad` (retiro o despacho) y, para los despachos, el `codigo_seguimiento`. Los cambios sobre una base existente están en `db/migracion_modalidad_seguimiento.sql` y `db/migracion_categorias_contacto.sql`.

El modelo utiliza cuatro entidades principales: `usuarios`, `productos`, `pedidos` y `detalle_pedido`. Los pedidos pertenecen a un usuario; cada pedido contiene líneas de detalle que enlazan el pedido con un producto. El detalle conserva el nombre y el precio unitario aplicado en la compra, para que el historial represente la operación aunque el catálogo cambie después. El total y los descuentos se calculan en el backend a partir del precio y el descuento vigentes en la base, no de valores enviados por el cliente.

```mermaid
erDiagram
    USUARIOS ||--o{ PEDIDOS : realiza
    PEDIDOS ||--|{ DETALLE_PEDIDO : contiene
    PRODUCTOS ||--o{ DETALLE_PEDIDO : identifica

    USUARIOS {
        bigint id PK
        varchar nombre
        varchar email UK
        text password_hash
        varchar rol
        boolean activo
        timestamptz creado_en
    }
    PRODUCTOS {
        varchar codigo PK
        varchar categoria
        varchar nombre
        varchar marca
        varchar modelo
        integer stock
        integer precio_clp
        smallint descuento_pct
        text imagen_url
        boolean activo
        timestamptz creado_en
    }
    PEDIDOS {
        bigint id PK
        bigint usuario_id FK
        timestamptz fecha
        varchar(20) estado
        bigint total_clp
        varchar(120) nombre_destinatario
        text direccion_entrega
        varchar(10) modalidad "retiro o despacho"
        varchar(60) codigo_seguimiento "solo despacho"
    }
    DETALLE_PEDIDO {
        bigint pedido_id PK, FK
        varchar producto_codigo PK, FK
        varchar nombre_producto
        integer cantidad
        bigint precio_unitario_clp
        bigint subtotal_clp "GENERATED ALWAYS AS cantidad * precio_unitario_clp STORED"
    }
```

Las restricciones de negocio conocidas incluyen email normalizado y único, rol `cliente`, `vendedor` o `admin`, stock no negativo, descuento entre 0 y 100, cantidad de línea mayor que cero y precio unitario no negativo. `subtotal_clp` lo calcula PostgreSQL como columna generada almacenada. El borrado administrativo de un producto es lógico (`activo=false`) para conservar referencias históricas. Durante el checkout la API rechaza códigos repetidos en una misma solicitud, valida cantidades, bloquea filas de producto para evitar sobreventa y revierte la transacción si algún producto no está disponible o no tiene stock suficiente.

**Confirmado contra RDS el 18-11-2026:** `pedidos.id` es `bigint`; `usuario_id` es `bigint` y referencia `usuarios(id)` con `ON DELETE RESTRICT`; `fecha` es `timestamptz` con `DEFAULT now()`; `estado` es `varchar(20)` limitado a `preparacion`, `despachado` o `entregado`; `total_clp` es `bigint` no negativo. Existe un índice por `(usuario_id, fecha DESC)`. En `detalle_pedido`, la clave primaria compuesta es `(pedido_id, producto_codigo)` y ambas columnas también son llaves foráneas. `pedido_id` referencia `pedidos(id)` con `ON DELETE CASCADE`; `producto_codigo` referencia `productos(codigo)` con `ON DELETE RESTRICT`. `subtotal_clp` es `bigint GENERATED ALWAYS ... STORED`. Estos campos y relaciones ya están reflejados en el ERD.

El catálogo inicial de diez productos se cargó en RDS. El esquema y el catálogo están versionados en [`db/schema.sql`](db/schema.sql) y [`db/seed.sql`](db/seed.sql); no contienen usuarios ni contraseñas.

## Contratos REST y pantallas

La especificación viva sigue el formato OpenAPI, un contrato estándar para describir rutas, entradas y respuestas [3]. Está versionada en [`src/openapi.json`](src/openapi.json). Al iniciar el servidor, el middleware `swagger-ui-express` presenta el contrato como interfaz interactiva en **`/api/docs`** [4] y el JSON descargable queda en **`/api/openapi.json`**. Swagger UI documenta ejemplos ficticios, respuestas y `Bearer JWT`; los ejemplos no son cuentas ni tokens reales. Que una ruta aparezca en el contrato no significa que esté disponible en el servidor desplegado hasta instalar los cambios y reiniciar el proceso.

Rutas actualmente implementadas en el código:

Todas las rutas viven bajo `/api/v1`; los alias antiguos `/api/...` siguen respondiendo por compatibilidad.

| Método y ruta | Acceso | Uso y resultado |
|---|---|---|
| `GET /api/v1/health` | Público | Disponibilidad del backend. |
| `GET /api/v1/db-check` | Público (actual) | Diagnóstico de conexión PostgreSQL; revisar su exposición antes de producción. |
| `POST /api/v1/contacto` | Público | Guarda un mensaje del formulario de contacto (tabla `mensajes_contacto`); `201`, `400`. |
| `GET /api/v1/categorias` | Público | Categorías con su cantidad de productos activos. |
| `POST /api/v1/categorias` | Admin | Crear categoría; `201`, `400`, `409` (nombre duplicado). |
| `PATCH /api/v1/categorias/{id}` | Admin | Renombrar; actualiza los productos asociados; `200`, `404`, `409`. |
| `DELETE /api/v1/categorias/{id}` | Admin | Eliminar; `409` si tiene productos asociados. |
| `GET /api/v1/productos` | Público | Catálogo, detalle, búsqueda, categorías y ofertas; solo productos activos. |
| `POST /api/v1/productos` | Admin | Crear producto; `201`, `400`, `401`, `403`, `409`. |
| `PUT /api/v1/productos/{codigo}` | Admin | Actualizar producto; `200`, `400`, `401`, `403`, `404`. |
| `PATCH /api/v1/productos/{codigo}/stock` | Admin, vendedor | Ajustar inventario. |
| `GET /api/v1/productos/criticos` | Admin, vendedor | Productos con stock menor o igual al umbral (`?umbral=`, por defecto 5). |
| `DELETE /api/v1/productos/{codigo}` | Admin | Retiro lógico; `200`, `401`, `403`, `404`. |
| `POST /api/v1/auth/register` | Público | Registrar cliente (rol asignado en servidor); `201`, `400`, `409`. |
| `POST /api/v1/auth/login` | Público | Verifica bcrypt y emite JWT; `200`, `401`. |
| `GET /api/v1/auth/me` | JWT válido | Perfil del usuario autenticado. |
| `GET /api/v1/usuarios` | Admin | Listar usuarios (sin `password_hash`). |
| `POST /api/v1/usuarios` | Admin | Crear usuario con rol; `201`, `400`, `401`, `403`, `409` (correo duplicado). |
| `GET /api/v1/usuarios/{id}` | Admin o dueño | Admin ve cualquiera; el resto solo su cuenta (`403`). |
| `PATCH /api/v1/usuarios/{id}` | Admin o dueño | Nombre/correo; rol y `activo` solo admin. |
| `DELETE /api/v1/usuarios/{id}` | Admin | Desactivación lógica; no permite auto-desactivarse (`400`). |
| `POST /api/v1/pedidos` | JWT válido | Checkout transaccional con `modalidad` `retiro` o `despacho` (la dirección solo es obligatoria con despacho); `201` o `409` si no hay stock. |
| `GET /api/v1/pedidos/mios` | JWT válido | “Mis pedidos”; usuario derivado del token. |
| `GET /api/v1/pedidos/admin` | Admin, vendedor | Panel de pedidos. |
| `GET /api/v1/pedidos/{id}` | Dueño, admin, vendedor | Detalle con líneas; `400`, `403` (pedido ajeno), `404`. |
| `PATCH /api/v1/pedidos/{id}/estado` | Admin, vendedor | Cambiar estado a `preparacion`, `despachado` o `entregado`; despachar un pedido con despacho exige `codigo_seguimiento`. |
| `GET /api/v1/reportes/ventas` | Admin | Ventas por período (`?desde=&hasta=`, AAAA-MM-DD): resumen, por día, por estado y top de productos. |

**Permisos por rol:** `cliente` compra y consulta sus pedidos; `vendedor` gestiona pedidos, inventario y ve el stock crítico; `admin` además administra productos y usuarios y consulta los reportes de ventas.

Los recursos protegidos devuelven `401` si falta el token o no es válido y `403` cuando el usuario autenticado no tiene rol suficiente. Las respuestas nunca incluyen `password_hash`. El checkout asigna el pedido al usuario del JWT, no acepta `usuario_id` del cliente. `GET /api/v1/pedidos/mios` filtra por ese mismo usuario, lo que impide consultar pedidos de otra persona cambiando un identificador en la URL.

**Swagger desplegado (EC2; la IP pública cambia al reiniciar el laboratorio):** `http://98.87.157.71:3000/api/docs`  
**Contrato OpenAPI JSON:** `http://98.87.157.71:3000/api/openapi.json`  
IP vigente el día de la presentación: `98.87.157.71`.

## Registro, sesión y seguridad

El registro normaliza el correo y asigna el rol `cliente` dentro del backend; no acepta que una persona se eleve a administradora mediante el formulario. El rol administrativo debe asignarse por un procedimiento controlado del equipo, directamente en la base con acceso restringido; el rol puede asignarse al crear un usuario (`POST /api/v1/usuarios`) o cambiarse con `PATCH /api/v1/usuarios/{id}`, ambas solo para `admin`. La primera cuenta admin se provisiona directamente en la base.

Las contraseñas se guardan con `bcryptjs`, usando factor de costo 12 y un límite de 8 a 72 bytes UTF-8. bcrypt incorpora sal en su formato de hash. OWASP prefiere Argon2id para sistemas nuevos; cuando se mantiene bcrypt, recomienda factor de trabajo al menos 10 y respetar su límite de entrada de 72 bytes. Se eligió bcryptjs para esta implementación JavaScript existente y el factor 12 supera ese mínimo, aunque debe medirse el costo en la instancia de despliegue y reevaluarse Argon2id antes de un uso real [1].

El servidor emite JWT HS256 con `sub` (id de usuario), `iss` (`audiomax-api`), `aud` (`audiomax-frontend`) y expiración configurada por `JWT_EXPIRES_IN` (por defecto `1h`). El backend limita algoritmos aceptados a HS256 y valida firma, emisor, destinatario y vencimiento. El JWT no cifra su contenido: no se incluyen contraseñas ni hashes. El frontend guarda la sesión en `sessionStorage`: sobrevive a recargas de la pestaña, se borra al cerrarla, al cerrar sesión, al expirar el token o ante un `401`. Al recargar, el frontend llama a `GET /api/v1/usuarios/{id}` (su propia cuenta) para verificar que el token siga vigente y la cuenta activa. Cerrar sesión no revoca una copia ya emitida; el token sigue siendo válido hasta `exp`, salvo que la cuenta se desactive, porque el middleware consulta la cuenta activa en cada solicitud. OWASP recomienda HTTPS, comprobación de claims del JWT y autorización en cada endpoint protegido [2].

**Controles ya observables:** Helmet (con `upgrade-insecure-requests` desactivado para poder servir Swagger por HTTP en el laboratorio);

**Pendientes antes de exponer el servicio a usuarios reales:** configurar y comprobar HTTPS extremo a extremo en EC2; cambiar la conexión TLS a RDS para verificar el certificado de AWS (la configuración actual usa `rejectUnauthorized: false`); añadir límites de intentos de login/registro y respuestas `429`; revisar si `GET /api/db-check` debe restringirse; y validar que los logs no capturen tokens o datos sensibles. OWASP requiere proteger credenciales y tokens en tránsito mediante HTTPS y controlar el acceso en cada endpoint [2]. CORS no sustituye la autorización.

## Diagramas de secuencia

Este diagrama representa el inicio de sesión y el uso posterior del token. El transporte de producción debe ser HTTPS; el servidor actual emite/valida el JWT y vuelve a consultar que la cuenta esté activa.

```mermaid
sequenceDiagram
    actor Cliente
    participant React
    participant API as Express API
    participant DB as PostgreSQL RDS
    Cliente->>React: correo y contraseña
    React->>API: POST /api/v1/auth/login (HTTPS en despliegue)
    API->>DB: buscar usuario por correo
    DB-->>API: usuario, hash, rol y estado
    API->>API: bcrypt.compare y firmar JWT HS256
    API-->>React: 200 accessToken, Bearer, expiresIn, usuario
    React->>React: guardar sesión en sessionStorage
    React->>API: GET /api/v1/usuarios/:id (verificación al recargar) + Authorization: Bearer token
    API->>API: verificar HS256, exp, iss, aud y subject
    API->>DB: comprobar que el usuario existe y está activo
    DB-->>API: perfil permitido
    API-->>React: 200 perfil sin hash ni contraseña
```

El frontend y el backend están en repositorios separados. En el checkout React envía nombre de destinatario, dirección, códigos y cantidades. La API valida esos datos, lee precios/descuentos/stock de PostgreSQL bajo bloqueo, calcula el total, inserta pedido y líneas, descuenta stock y confirma todo en una transacción; si falla una condición, revierte y devuelve error.

## Instalación y configuración

Requisitos: Node.js compatible con Express 5 (Node 18 o superior), npm y acceso de red a una instancia PostgreSQL. En AWS, el grupo de seguridad de RDS debe aceptar conexiones desde el grupo de seguridad EC2 en el puerto PostgreSQL; no se debe abrir la base a todo Internet.

```bash
git clone https://github.com/aaronhernandez2006/sonidovivo-backend.git
cd sonidovivo-backend
npm ci
cp .env.example .env
nano .env
```

Antes de arrancar, crear las tablas y cargar el catálogo en una base PostgreSQL vacía (los archivos no contienen usuarios ni contraseñas):

```bash
psql "host=<endpoint> dbname=<base> user=<usuario> sslmode=require" -f db/schema.sql
psql "host=<endpoint> dbname=<base> user=<usuario> sslmode=require" -f db/seed.sql
```

`psql` pide la contraseña de forma interactiva; no se escribe en el comando.

Si la base ya existía con el esquema anterior (sin `modalidad` ni `codigo_seguimiento` en `pedidos`), aplicar una sola vez, o las veces que haga falta porque es idempotente:

```bash
psql "host=<endpoint> dbname=<base> user=<usuario> sslmode=require" -f db/migracion_modalidad_seguimiento.sql
psql "host=<endpoint> dbname=<base> user=<usuario> sslmode=require" -f db/migracion_categorias_contacto.sql
```


```bash
npm run dev       # desarrollo con reinicio al cambiar archivos
npm start         # ejecución normal
```

Al arrancar, abrir `http://localhost:3000/api/v1/health`, `http://localhost:3000/api/v1/db-check` y `http://localhost:3000/api/docs`. Para la prueba desde la computadora del equipo, usar el host y puerto de EC2 que corresponda. El backend debe estar ejecutándose y la política de red debe permitir el acceso. No publicar contraseñas en comandos, capturas, historial de shell o informes.

Para obtener una cuenta cliente, usar `POST /api/v1/auth/register`. El registro público siempre asigna `cliente`; un admin puede crear cuentas `vendedor` o `admin` desde el frontend (`/admin/usuarios`) o con `POST /api/v1/usuarios`. La primera cuenta admin debe provisionarse de forma controlada en RDS, sin compartir la clave ni incluirla en el repositorio.

## Avance y resultados comprobados

**Implementado:** conexión del backend con RDS PostgreSQL; catálogo inicial persistente; registro, login y perfil con JWT; tres roles (`cliente`, `vendedor`, `admin`) con autorización por endpoint; CRUD de usuarios (incluida la creación con rol) con desactivación lógica; compra con transacción y control de stock; historial y detalle de pedido; gestión de pedidos e inventario para vendedor/admin; CRUD de productos con retiro lógico; documentación Swagger; frontend React conectado vía Axios con rutas protegidas. categorías gestionables; retiro o despacho con código de seguimiento; stock crítico; reporte de ventas; formulario de contacto.

**Probado según la ejecución comunicada por el equipo el 18 de noviembre de 2026:** registro/login/perfil; compra e historial; `npm run test:run` y `npm run build` del frontend; `node --check` del servidor y rutas; prueba de autorización que devolvió HTTP `403` para un cliente en `GET /api/pedidos/admin` y `POST /api/productos`, y eliminó la cuenta temporal al finalizar. Estos son resultados reportados desde la instancia del equipo, no una ejecución contra RDS realizada desde este repositorio documental.

## Estado del avance (usuarios, roles y autenticación)

| Operación / Componente | Diseñado | Implementado | Probado | Nota |
| --- | :---: | :---: | :---: | --- |
| Tabla `usuarios` y roles (`cliente`, `vendedor`, `admin`) | Sí | Sí | Sí | PostgreSQL en RDS (`db/schema.sql`), email normalizado y contraseñas con bcrypt |
| Registro (`POST /api/v1/auth/register`) | Sí | Sí | Sí | Rol inicial `cliente` asignado por el servidor; `409` en duplicado |
| Inicio de sesión (`POST /api/v1/auth/login`) | Sí | Sí | Sí | JWT HS256 con vigencia (`1h`); `401` genérico ante credenciales inválidas |
| Perfil actual (`GET /api/v1/auth/me`) | Sí | Sí | Sí | Valida firma, expiración y cuenta activa en BD |
| Listar usuarios (`GET /api/v1/usuarios`) | Sí | Sí | Sí | Solo `admin`; `401` sin token, `403` para otros roles, sin `password_hash` |
| Consultar usuario (`GET /api/v1/usuarios/:id`) | Sí | Sí | Sí | `admin` ve cualquiera; otros roles solo su propia cuenta (`403` si cambian el ID) |
| Modificar usuario (`PATCH /api/v1/usuarios/:id`) | Sí | Sí | Sí | Nombre/correo propio o `admin`; rol y estado `activo` solo `admin` |
| Desactivar usuario (`DELETE /api/v1/usuarios/:id`) | Sí | Sí | Sí | Borrado lógico (`activo = false`) solo `admin`; impide auto-desactivación (`400`) e invalida el token |
| Crear usuario (`POST /api/v1/usuarios`) | Sí | Sí | Si | Solo `admin`; valida correo, contraseña 8–72 bytes y rol; `409` si el correo existe |
| Detalle de pedido (`GET /api/v1/pedidos/:id`) | Sí | Sí | Si | Dueño, vendedor o admin; `403` para pedidos ajenos |
| Documentación Swagger (`/api/docs`) | Sí | Sí | Sí | Todos los endpoints `/api/v1` documentados y probados con Bearer JWT |
| Retiro o despacho (POST /api/v1/pedidos) | Sí | Sí | Si | Dirección obligatoria solo con despacho; la modalidad queda en el pedido |
| Código de seguimiento (PATCH /api/v1/pedidos/:id/estado) | Sí | Sí | Pendiente | Obligatorio para despachar un pedido con despacho (400 si falta) |
| Stock crítico (GET /api/v1/productos/criticos) | Sí | Sí | Si | Admin y vendedor; umbral configurable (por defecto 5) |
| Reporte de ventas (GET /api/v1/reportes/ventas) | Sí | Sí | Si | Solo admin; por día, por estado y top de productos |
| Categorías (GET, POST, PATCH y DELETE /api/v1/categorias) | Sí | Sí | Si | Escritura solo admin; 409 al eliminar una con productos activos |
| Contacto (POST /api/v1/contacto) | Sí | Sí | Si | Público; guarda en `mensajes_contacto` |

**Pendiente de verificar luego de instalar estos cambios:** abrir `/api/docs` en EC2; descargar `/api/openapi.json`; probar con un JWT de cliente y un JWT admin sin usar credenciales reales en la documentación; comprobar el despliegue HTTPS, el alcance de CORS, el TLS de RDS y la restricción de red; agregar pruebas automatizadas para las rutas backend; y comprobar que el docente tenga permiso de lectura en la carpeta de Drive.

## Referencias

[1]: https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html "OWASP Password Storage Cheat Sheet"
[2]: https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html "OWASP REST Security Cheat Sheet"
[3]: https://spec.openapis.org/oas/v3.0.3 "OpenAPI Specification 3.0.3"
[4]: https://www.npmjs.com/package/swagger-ui-express "swagger-ui-express en npm"

