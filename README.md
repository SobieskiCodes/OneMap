# OneMap

Pharmaceutical track-and-trace visualization platform. Displays drug supply chain events (manufactured, shipped, received, dispensed) across an interactive map with clustered markers, heatmap view, timeline filtering, and a sortable/filterable data table.

Built with FastAPI + SQLite on the backend and React + MapLibre GL + Tailwind on the frontend.

## Quick Start

### Option 1: Docker (Recommended)

```bash
docker compose build
docker compose up
```

- App: http://localhost:80
- API: http://localhost:8000/docs

### Option 2: Native Development

**Prerequisites:** Python 3.11+, Node.js 18+, Docker Desktop (for tile generation on Windows)

**Backend:**
```bash
cd backend
pip install -e .
uvicorn app.main:app --reload --port 8000
```

**Frontend:**
```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 in your browser.

The app starts with an **empty database**. Add data through the UI or API.

### Generate Test Data (Optional)

**Via API (recommended):**
```bash
# Create a fake data source directly
curl -X POST "http://localhost:8000/api/generate/fake-data?profile=demo"
```

**Via UI:** Add Data Source → Generate Data → Select profile

**Profiles:** `demo` (~70k events), `medium` (~250k), `large` (~500k), `stress` (~1M)

## Data Sources

The app imports data from external sources. All sources are treated equally and can be toggled on/off or deleted.

**Supported connectors:**
- **CSV upload** - drag and drop CSV files
- **SQLite upload** - upload `.db` files with a `drug_events` table
- **SQL Server / Azure SQL** - connect to external databases (SQL Auth or Azure AD)

**Coming soon:** PostgreSQL, MySQL, Oracle, REST API, SFTP

## Project Structure

```
backend/
  app/
    main.py              # FastAPI app, CORS, router registration
    database.py          # SQLAlchemy engine + session (SQLite), migrations
    models.py            # DrugEvent, DataSource, TileSet ORM models
    schemas.py           # Pydantic response schemas
    generate_data.py     # Fake data factory (outputs standalone .db files)
    tasks.py             # Background tile generation, mbtiles metadata, sync
    routers/
      events.py          # /api/events — paginated list, heatmap, stats, clusters
      reference.py       # /api/ref — drug names, manufacturers
      sources.py         # /api/sources — CRUD + CSV/SQLite/SQL Server connectors
      tiles.py           # /api/tiles — vector tile serving from mbtiles

frontend/src/
  App.tsx                # Root layout — sidebar, header, map/table toggle, API health banner
  api/
    client.ts            # React Query hooks (useEvents, useMapEvents, useAllEvents, etc.)
    sources.ts           # Data source API hooks (CRUD + upload mutations)
  components/
    data/
      AddDataSourceWizard.tsx  # Modal wizard for importing CSV/SQLite data sources
      DataTable.tsx      # Full-page events table with client-side sort/filter/pagination
      DataSourcesPanel.tsx     # Source list with toggle switches, delete, wizard trigger
    layout/
      HeaderBar.tsx      # Top bar with view toggle
      RightPanel.tsx     # Collapsible filter panel
      Sidebar.tsx        # Navigation sidebar
    map/
      MapView.tsx        # MapLibre GL map with clustered markers + heatmap layer
      ClusterEventsPanel.tsx  # Slide-up panel showing events for a clicked cluster
    stats/
      StatsCards.tsx     # Summary stat cards
    timeline/
      TimeSlider.tsx     # Date range filter slider
    ui/
      EventsTable.tsx    # Reusable table with column sorting, per-column filtering, pagination
      ThemeToggle.tsx    # Light/dark theme switch
  hooks/
    useTableControls.ts  # React hook wrapping sort + filter state
  store/
    filters.ts           # Zustand store for global filters (entity type, date, bounds, etc.)
    theme.ts             # Theme state
  types/
    index.ts             # DrugEvent, DataSource, FilterState, EventsResponse interfaces
  utils/
    tableFilters.ts      # Pure utility functions: parseFilterExpression, matchesFilter, applySort
```

## Features

### Data Source Management
- Connector grid with **CSV, SQLite, and SQL Server/Azure SQL** active, plus coming-soon placeholders
- **SQL Server connector** supports SQL Authentication and Azure AD Service Principal auth
- Drag-and-drop file upload with validation and progress feedback
- Sources listed in sidebar with enable/disable toggle and two-click delete confirmation
- **Instant toggle**: Enabling/disabling a source filters events client-side with no network delay
- **Automatic tile generation**: Tiles generated in background after import, with status indicators
- **Cascade deletion**: Deleting a source removes its events, tiles, and database records

### Map View
- Clustered markers colored by dominant entity type (manufacturer=blue, distributor=amber, pharmacy=green, hospital=red)
- **Hybrid rendering**: Single large source uses vector tiles; multiple sources use tiles + GeoJSON overlay
- Click a cluster to open a slide-up panel with all events at that location
- Heatmap toggle showing event density weighted by quantity

### Timelapse
- Animated playback showing data accumulation over time (Day / Week / Month steps)
- Pre-computed snapshots: all cluster states fetched upfront — smooth animation with no per-frame network requests
- Speed control (0.5x / 1x / 2x / 5x) and pause at any point

### Table View
- All events loaded client-side with column sorting and per-column filtering
- Filter operators: `>`, `<`, `>=`, `<=`, `=`, `!=`, and bare text for contains
- Pagination with page size of 25

### Filtering
- Global sidebar filters: entity type, event type, drug name, date range
- Drug filter quick actions: "None" (hide all), "All" (show all), "Only these" (filter to search matches)
- Map bounds filtering for table view — table updates as you pan/zoom

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/events` | Paginated events with filtering (max 500/page) |
| GET | `/api/events/bulk` | All events matching filters (single request) |
| GET | `/api/events/clusters` | Server-side clustered events by zoom/bounds |
| GET | `/api/events/clusters/timelapse` | Pre-computed cluster snapshots for timelapse |
| GET | `/api/events/heatmap` | Aggregated lat/lng points for heatmap |
| GET | `/api/events/stats` | Summary statistics |
| GET | `/api/events/date-range` | Min/max dates in dataset |
| GET | `/api/tiles/{source_id}/{z}/{x}/{y}.pbf` | Vector tiles for map rendering |
| GET | `/api/ref/drugs` | All drug names |
| GET | `/api/ref/manufacturers` | All manufacturer names |
| GET | `/api/sources` | List data sources with event counts and tile status |
| POST | `/api/sources/upload/csv` | Upload CSV file as new data source |
| POST | `/api/sources/upload/sqlite` | Upload SQLite DB as new data source |
| POST | `/api/sources/test/sqlserver` | Test SQL Server/Azure SQL connection |
| POST | `/api/sources/connect/sqlserver` | Import from SQL Server/Azure SQL |
| PATCH | `/api/sources/{id}` | Toggle source enabled/disabled |
| DELETE | `/api/sources/{id}` | Delete data source (cascade) |
| POST | `/api/sources/{id}/regenerate-tiles` | Regenerate tiles for a source |
| GET | `/api/generate/profiles` | List available fake data profiles |
| POST | `/api/generate/fake-data` | Generate fake data source |
| DELETE | `/api/generate/fake-data/all` | Delete all generated sources |
| GET | `/api/health` | Health check |

## Architecture Decisions

- **App starts empty** — no pre-seeded data. All data enters through import flow. This keeps the architecture clean and treats all sources equally.
- **Shared events cache** — Map and Table views share a single React Query cache entry. Switching views is instant with no network request.
- **Instant source toggle** — Toggling a source filters the shared cache client-side instead of refetching.
- **Hybrid tile+overlay rendering** — Large sources use vector tiles while smaller sources render as GeoJSON overlay.
- **Self-describing tiles** — Each .mbtiles file embeds metadata for recovery if app database is reset.
- **Cascade deletion** — Deleting a source removes events, tiles, and tracking records.

## Tech Stack

**Backend**: FastAPI, SQLAlchemy, SQLite, Pydantic, Uvicorn, python-multipart, pyodbc

**Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4, MapLibre GL, React Query, Zustand, Lucide Icons

**Tile Generation**: tippecanoe (Docker on Windows, baked into container for K8s)

