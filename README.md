# OneMap

A general-purpose platform for turning large geospatial event datasets into interactive maps, heatmaps, and temporal ("timelapse") analysis. OneMap is built around a domain-agnostic event model (location, timestamp, entity type, quantity) and is demonstrated here on pharmaceutical supply-chain data.

Backend: FastAPI + SQLAlchemy. Frontend: React 19 + MapLibre GL + Tailwind. Renders datasets up to ~1M events via vector tiles, and is container/Kubernetes-ready (AKS).

> **Background:** OneMap began as a self-directed project to explore how to make large volumes of geolocated, time-series event data explorable and decision-ready. Pharmaceutical supply-chain data is used as the worked example because it is high-volume, spatial, and easy to reason about, but the underlying engine is not pharma-specific: any dataset of timestamped, geolocated events fits the same model.

## What it does today

- **Interactive map** with clustered markers (colored by entity type) and a density heatmap weighted by quantity.
- **Timelapse playback** that animates how data accumulates over time (day / week / month steps), with speed control and pause.
- **Filterable data table** with client-side sorting, per-column filtering, and pagination, kept in sync with the map view.
- **Pluggable data-source connectors**: CSV, SQLite, and SQL Server / Azure SQL (SQL Auth or Azure AD), with more planned. Sources can be toggled on/off or deleted, and the app starts empty so all data enters through import.
- **Scales to ~1M events** using background-generated vector tiles, with a hybrid tile + GeoJSON rendering strategy so both large and small sources stay fast.

## Where it's going

The point of a clean geospatial event foundation is what you can build on top of it. OneMap is designed to serve as that base layer for:

- **Demand forecasting** over temporal, spatial event data.
- **Shortage and anomaly detection**, surfacing unusual patterns before they cascade.
- **Flow intelligence and notifications**, turning movement signals into action for the parties who need them.

Using pharma as the concrete example: you can watch a product (say, a high-demand GLP-1) move through the supply chain, see where demand is spiking, and spot shortages forming. The same event model applies to any flow of any entity, from retail and logistics to operational and financial data.

> These are roadmap directions. The current release focuses on the ingestion, visualization, and temporal-analysis foundation that the predictive layer is meant to sit on.

## Quick Start

### Option 1: Docker (recommended)

```
docker compose build
docker compose up
```

- App: http://localhost:80
- API: http://localhost:8000/docs

### Option 2: Native development

**Prerequisites:** Python 3.11+, Node.js 18+, Docker Desktop (for tile generation on Windows)

**Backend:**

```
cd backend
pip install -e .
uvicorn app.main:app --reload --port 8000
```

**Frontend:**

```
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. The app starts with an **empty database**; add data through the UI or API.

### Generate test data (optional)

```
# Create a synthetic data source directly
curl -X POST "http://localhost:8000/api/generate/fake-data?profile=demo"
```

Profiles: `demo` (~70k events), `medium` (~250k), `large` (~500k), `stress` (~1M).

## Data Sources

All sources are treated equally and can be toggled on/off or deleted.

**Active connectors:** CSV upload, SQLite upload, and SQL Server / Azure SQL (SQL Authentication or Azure AD Service Principal).

**Planned:** PostgreSQL, MySQL, Oracle, REST API, SFTP.

> **Note on schema:** the current reference schema models pharmaceutical supply-chain events (its import format and the `/api/ref/*` endpoints reflect that demo domain). The core abstraction the engine renders is generic: an event with a location, a timestamp, an entity type, and a quantity. Adapting to a new domain is a schema/import change, not a rewrite of the map, tiling, timelapse, or filtering layers.

## Features

**Data source management** — connector grid with active + planned sources, drag-and-drop upload with validation, instant client-side enable/disable, automatic background tile generation with status indicators, and cascade deletion (removing a source cleans up its events, tiles, and records).

**Map view** — clustered markers colored by dominant entity type; hybrid rendering (vector tiles for large sources, tiles + GeoJSON overlay for multiple sources); click a cluster for a slide-up panel of its events; heatmap toggle weighted by quantity.

**Timelapse** — animated accumulation over time with pre-computed cluster snapshots (smooth playback, no per-frame network requests), speed control (0.5x–5x), and pause.

**Table view** — all events client-side with column sorting, per-column filter operators (`>`, `<`, `>=`, `<=`, `=`, `!=`, and bare-text contains), and pagination.

**Filtering** — global filters (entity type, event type, name, date range) plus map-bounds filtering, so the table updates as you pan and zoom.

## Project Structure

```
backend/app/
  main.py            # FastAPI app, CORS, router registration
  database.py        # SQLAlchemy engine + session, migrations
  models.py          # Event, DataSource, TileSet ORM models
  schemas.py         # Pydantic response schemas
  generate_data.py   # Synthetic data factory (standalone .db files)
  tasks.py           # Background tile generation, mbtiles metadata, sync
  routers/           # events, reference, sources, tiles

frontend/src/
  api/               # React Query hooks (events, sources, uploads)
  components/
    data/            # import wizard, data table, sources panel
    layout/          # header, filter panel, sidebar
    map/             # MapLibre GL map, cluster panel
    stats/ timeline/ ui/
  store/             # Zustand stores (filters, theme)
  utils/             # filter parsing, sort helpers
```

## API Endpoints (selected)

| Method | Path | Description |
| ------ | ---- | ----------- |
| GET | `/api/events` | Paginated events with filtering (max 500/page) |
| GET | `/api/events/bulk` | All events matching filters (single request) |
| GET | `/api/events/clusters` | Server-side clustering by zoom/bounds |
| GET | `/api/events/clusters/timelapse` | Pre-computed cluster snapshots for timelapse |
| GET | `/api/events/heatmap` | Aggregated points for the heatmap |
| GET | `/api/events/stats` | Summary statistics |
| GET | `/api/tiles/{source_id}/{z}/{x}/{y}.pbf` | Vector tiles for rendering |
| GET | `/api/sources` | List sources with event counts and tile status |
| POST | `/api/sources/upload/csv` | Upload CSV as a new source |
| POST | `/api/sources/connect/sqlserver` | Import from SQL Server / Azure SQL |
| PATCH | `/api/sources/{id}` | Toggle source enabled/disabled |
| DELETE | `/api/sources/{id}` | Delete source (cascade) |
| GET | `/api/health` | Health check |

Full interactive docs are available at `/docs` (FastAPI / OpenAPI).

## Architecture Notes

- **Starts empty.** All data enters through the import flow, which keeps ingestion uniform and treats every source equally.
- **Shared cache.** Map and table share a single React Query cache entry, so switching views is instant.
- **Instant source toggle.** Enabling/disabling a source filters the shared cache client-side rather than refetching.
- **Hybrid tile + overlay rendering.** Large sources render as vector tiles; smaller ones as GeoJSON overlay.
- **Self-describing tiles.** Each `.mbtiles` file embeds metadata so it can recover if the app database is reset.

## Tech Stack

**Backend:** FastAPI, SQLAlchemy, SQLite, Pydantic, Uvicorn, pyodbc

**Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, MapLibre GL, React Query, Zustand

**Tiling / deploy:** tippecanoe for vector-tile generation (baked into the container image), Docker, Kubernetes (AKS)
