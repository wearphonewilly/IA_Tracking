# IA Tracking — Dashboard de Visibilidad en IAs

Dashboard interactivo construido con **Flask** para medir, comparar y reportar la visibilidad de tus marcas/keywords y competidores en las respuestas de múltiples modelos de IA.

---

## Arquitectura

```text
├── app.py                  # Servidor Flask, rutas web, API REST y motor de tracking
├── storage.py              # Capa de almacenamiento (Supabase -> Firestore -> SQLite)
├── supabase/
│   └── schema.sql          # Esquema PostgreSQL listo para Supabase SQL Editor (con RLS)
├── templates/              # Plantillas Jinja2 (dashboard, queries, detalle, reportes, ajustes)
├── static/                 # Estilos, scripts y activos estáticos
├── .well-known/            # Archivos de verificación estáticos
├── vercel.json             # Configuración de despliegue en Vercel
├── requirements.txt        # Dependencias Python
└── .env.example            # Plantilla de variables de entorno
```

### Backends de Almacenamiento (`storage.py`)

El proyecto usa un patrón *Repository/Adapter* con autodetección (o selección explícita con `STORAGE_BACKEND=supabase|firestore|sqlite`):

1. **Supabase (Recomendado)** — Se activa cuando `SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` (o `SUPABASE_KEY`) están definidos. Utiliza la API REST (PostgREST) con `requests`, sin dependencias pesadas en Vercel ni incompatibilidades con Python 3.9+.
2. **Firebase Firestore (Legacy/Opcional)** — Se activa si no hay Supabase y existe `serviceAccountKey.json` o `FIREBASE_SERVICE_ACCOUNT` con `firebase-admin` instalado.
3. **SQLite local (Fallback automático)** — Usa `dashboard.db` en local y migra automáticamente las columnas faltantes (`competitors`, `sources`, `competitors_found`, `elapsed_seconds`).

---

## Modelos de IA Soportados

| Proveedor | Modelos |
| --- | --- |
| **Groq** | Llama 4 Maverick, Llama 4 Scout, Qwen 3, Llama 3.1 8B Instant, SambaNova GPT-OSS 120B |
| **OpenAI** | GPT 5.2 |
| **Google** | Gemini 2.0 Flash |
| **OpenRouter** | DeepSeek Chat, GPT 5.2 (via OpenRouter) |
| **Perplexity** | Sonar Pro, Sonar Reasoning Pro |

---

## Configuración Local

1. **Crear entorno virtual e instalar dependencias:**

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

2. **Configurar variables de entorno:**

```bash
cp .env.example .env
```

Edita `.env` y agrega las API keys de los proveedores que vayas a utilizar (`GROQ_API_KEY`, `GOOGLE_API_KEY`, `OPEN_ROUTER_KEY`, `OPENAI_API_KEY`, `PERPLEXITY_API_KEY`) y opcionalmente tus credenciales de Supabase.

3. **Ejecutar el servidor:**

```bash
python app.py
```

Abre `http://localhost:5000` en tu navegador.

---

## Configuración de Supabase

1. Crea un proyecto en [Supabase](https://supabase.com).
2. Ve a **SQL Editor** → **New Query**.
3. Copia y ejecuta el contenido completo de [`supabase/schema.sql`](supabase/schema.sql).
   - Esto crea las tablas `profiles`, `queries` y `tracking_results`, índices de rendimiento, trigger automático de `updated_at` y políticas RLS.
4. Ve a **Project Settings → API** y copia:
   - `Project URL` → `SUPABASE_URL`
   - `service_role` key (solo servidor) → `SUPABASE_SERVICE_ROLE_KEY`
5. Configura ambas variables en `.env` (local) y en **Vercel → Settings → Environment Variables** (producción).

> **Seguridad:** nunca expongas `SUPABASE_SERVICE_ROLE_KEY` ni tus API keys de IA en el frontend. El endpoint `/api/settings/status` únicamente devuelve valores booleanos.

---

## Despliegue en Vercel

El archivo `vercel.json` ya está configurado para desplegar `app.py` con `@vercel/python`.

1. Conecta el repositorio en Vercel.
2. Configura las variables de entorno en el panel del proyecto:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `GROQ_API_KEY`, `GOOGLE_API_KEY`, `OPEN_ROUTER_KEY`, `OPENAI_API_KEY`, `PERPLEXITY_API_KEY` (según los modelos activos)
3. Realiza el deploy y verifica el estado en `GET /api/health`.

---

## Endpoints Principales

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/health` | Estado del servicio y backend activo |
| `GET` | `/api/settings/status` | Proveedores configurados (booleanos, sin secretos) |
| `GET` | `/api/models` | Modelos disponibles con flag `configured` |
| `GET` | `/api/queries` | Lista de queries enriquecidas con métricas |
| `POST` | `/api/queries` | Crear una nueva query |
| `PUT` | `/api/queries/<id>` | Actualizar una query existente |
| `DELETE` | `/api/queries/<id>` | Eliminar una query y sus resultados |
| `POST` | `/api/queries/<id>/track` | Ejecutar tracking de una query |
| `GET` | `/api/queries/<id>/results` | Resultados históricos de una query |
| `POST` | `/api/track-all` | Ejecutar tracking para todas las queries |
| `GET` | `/api/stats` | KPIs globales y tendencias |
| `GET` | `/api/chart-data?days=30` | Series temporales para gráficos |
| `GET` | `/api/ranking` | Ranking de marcas y competidores |
| `GET` | `/api/top-prompts` | Prompts con mejor desempeño real |
| `GET` | `/api/reports?days=30` | Tabla detallada de reportes y cambio 24h |

---

## Notas de Uso

- Cada línea en el campo de prompt se trata como una pregunta independiente.
- Usa `{keyword}` como placeholder en tus preguntas para reemplazarlo automáticamente por cada keyword.
- Si agregas competidores a una query, el motor de tracking detectará sus menciones en cada respuesta (`competitors_found`) y los incluirá en el ranking.
