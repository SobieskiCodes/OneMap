# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

OneMap is a drug supply chain visualization platform with a FastAPI backend and React 19 frontend. It displays drug events (manufactured, shipped, received, dispensed) on an interactive map with filtering, timelapse, and multi-source data management.

**Key concept:** The app config database starts empty. All data enters through the import flow (CSV upload, SQLite upload, SQL Server connect). There is no pre-seeded data.

## Development Commands

### Backend (FastAPI + SQLite)
```bash
cd backend
pip install -e .                          # Install in dev mode
python -m uvicorn app.main:app --reload   # Start API on localhost:8000
```

### Generate Fake Data (for testing)

**Via API (recommended):**
```bash
# Create a fake data source directly (appears in UI, toggleable/deletable)
curl -X POST "http://localhost:8000/api/generate/fake-data?profile=demo"
curl -X POST "http://localhost:8000/api/generate/fake-data?profile=medium"
curl -X POST "http://localhost:8000/api/generate/fake-data?profile=stress"

# Delete all generated sources at once
curl -X DELETE http://localhost:8000/api/generate/fake-data/all
```

**Via UI:** Add Data Source → Generate Data → Select profile

**Via CLI (standalone file):**
```bash
python -m app.generate_data --profile demo --output fake-demo.db
# Then import: curl -X POST http://localhost:8000/api/sources/upload/sqlite -F "name=Demo" -F "file=@fake-demo.db"
```

### Frontend (React + Vite)
```bash
cd frontend
npm install
npm run dev      # Start dev server on localhost:5173
npm run build    # Production build
npm run lint     # ESLint
```

### Development Control (PowerShell)
```powershell
.\scripts\dev.ps1 start              # Start both services
.\scripts\dev.ps1 stop               # Stop all services
.\scripts\dev.ps1 status             # Show running services
.\scripts\dev.ps1 logs backend       # Tail logs
```

### Docker
```bash
docker compose up                    # Run full app (backend + frontend)
docker compose up -d                 # Run in background
docker compose down                  # Stop all services
docker compose build                 # Rebuild images
docker compose --profile tools up redis  # Start Redis for caching
```

## Architecture

### App Config Database

SQLite database that **starts empty**. All data enters through import flow.

| Table | Purpose |
|-------|---------|
| `data_sources` | Registry of imported sources |
| `drug_events` | Aggregated events from all sources |
| `tile_sets` | Tile generation metadata |

All sources are equal - fake generated data, CSV uploads, SQL Server imports all go through the same flow and can all be toggled/deleted.

### Frontend-Backend Data Flow

**Shared Events Cache Pattern:** The frontend fetches all events once via `/api/events/bulk?include_disabled=true` and caches them under a single React Query key `['sharedEvents']`. Both Map and Table views filter this cached data client-side, enabling instant view switching without network requests.

**Data Source Toggling:** Toggling a source enabled/disabled filters the cached data client-side for immediate UI response. The database update happens via `PATCH /api/sources/{id}` in the background.

### Map Rendering Strategy
1. **Single source, no filters:** Vector tiles (pre-generated MBTiles via tippecanoe)
2. **Multiple sources:** Hybrid mode - tiles for largest source + GeoJSON overlay for others
3. **With filters:** Server-side clustering via geohash
4. **Timelapse:** Pre-computed cluster snapshots for all time steps

### State Management
- **Zustand stores:** `filters.ts` (global filters), `theme.ts` (dark mode), `loading.ts` (progress)
- **React Query:** Server state with 10-minute stale time for bulk data
- **Local state:** UI-only concerns (modals, panels)

### Data Source Workflow
Sources follow a state machine: `pending → generating → ready | error`
- Background task generates tiles on import
- Cascade deletion removes events + tiles
- Tile sync on startup reconciles disk with database
- Timelapse snapshots generated in parallel (4 workers) for ~4x speedup

### Key Backend Files
- `app/main.py` - FastAPI app, CORS, routers
- `app/models.py` - SQLAlchemy: DrugEvent, DataSource, TileSet
- `app/database.py` - Engine, sessions, migrations
- `app/tasks.py` - Background tile generation
- `app/routers/` - API endpoints by domain
- `app/generate_data.py` - Fake data factory (outputs standalone .db files)

### Key Frontend Files
- `src/api/client.ts` - React Query hooks (useEvents, useSharedEvents)
- `src/store/filters.ts` - Global filter state
- `src/components/map/MapView.tsx` - MapLibre GL canvas
- `src/components/data/DataSourcesPanel.tsx` - Source management

## API Endpoints

**Events:** `/api/events`, `/api/events/bulk`, `/api/events/clusters`, `/api/events/clusters/timelapse`
**Sources:** `/api/sources`, `/api/sources/upload/csv`, `/api/sources/upload/sqlite`, `/api/sources/connect/sqlserver`
**Generate:** `/api/generate/profiles`, `/api/generate/fake-data?profile=demo` (POST)
**Tiles:** `/api/tiles/{source_id}/{z}/{x}/{y}.pbf`
**Reference:** `/api/ref/drugs`, `/api/ref/manufacturers`

## Filter Conventions

- Empty filter array = show all (not hide all)
- Drug filter special case: `['__NONE__']` hides all drugs
- Map bounds applied dynamically on pan/zoom

## Database

SQLite with WAL mode for concurrency. 30-second busy timeout. For K8s deployment, mount on a Persistent Volume (single pod). No database migration needed.

## Deployment

**Docker (local/testing):**
```bash
docker compose up        # Frontend at :3000, Backend at :8000
```

**AKS:** See `docs/DEPLOY_PLAN.md` for Kubernetes manifests and CI/CD workflow.
