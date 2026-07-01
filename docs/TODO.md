# TODO

Work items and known issues for OneMap.

---

## High Priority

### ~~1. Light/Dark Mode~~ DONE
- Implemented via CSS custom property overrides (`--color-slate-*`, `--color-gray-*`) in `index.css`
- Inverts the entire slate/gray color scale under `.light` — all components themed automatically
- Map basemap switches between CARTO dark/light tiles
- Accent gradients (blue, emerald, violet buttons/icons) preserve white text

### ~~2. Timelapse Animation — State-Based Stepping~~ DONE
- Rewrote `TimeSlider.tsx` with discrete time bucket stepping (Day / Week / Month selector)
- **Pre-computed snapshots**: `/api/events/clusters/timelapse` endpoint fetches all cluster snapshots upfront before playback starts — no per-frame network requests
- Server-side geohash clustering groups events by location, returns cluster counts broken down by entity type
- `timelapseSnapshots` stored in Zustand; `MapView` swaps cluster data per step from pre-loaded snapshots
- Speed control (0.5x / 1x / 2x / 5x) adjusts interval; step counter shows progress during playback
- **Click to explore**: When paused, clicking a cluster fetches events for that location/date and shows them in the side panel (same UX as tile clusters)
- Text labels hidden during playback for smoother rendering, restored when paused
- Fixes React setState-during-render warning — `setDateRange` moved out of `setCurrentValue` updater into its own `useEffect`

**Timelapse Tiles (NEW):**
- **Pre-generated timelapse tiles**: `/api/sources/{id}/regenerate-tiles?timelapse=true` generates snapshot tiles
- Timelapse tiles stored in `tiles/{source_id}/timelapse/{YYYY-MM-DD}.mbtiles`
- Adaptive granularity: daily for last month, weekly for last year, monthly for older data
- **Parallel generation**: 4 workers process timelapse snapshots concurrently (4x faster)
- UI shows timelapse ready status (purple badge) in DevToolsPanel
- Separate regeneration options: "Tiles Only" (fast) vs "+ Timelapse" (includes snapshots)
- If tiles available, TimeSlider uses them automatically; otherwise falls back to server-side clusters

**Learnings:**
- Bounds must be set on map `load` event, not just `moveend` — otherwise timelapse can't fetch snapshots until user pans
- When playback ends naturally (reaches last frame), must update both local state (`setIsPlaying`) AND store state (`setTimelapsePlaying`) — forgetting the store leaves map stuck on server-clusters layer
- Use `useFilterStore.getState()` inside event handlers to get current values (closures capture stale state)

### ~~3. More Seed Data — Volume and Variety~~ DONE
- Rewrote `seed.py`: 25 drugs, 20 manufacturers, 15 distributors, 50 dispensers across 5 phased waves
- Entities introduced gradually via `PHASE_DATES` (Jan 2023, Jul 2023, Jan 2024, Jul 2024, Jan 2025) to simulate network growth
- Power-curve growth function (`progress^growth_power`) ramps event volume over time
- CLI args: `--target` (event count), `--start`/`--end` (date range), `--growth` (curve exponent), `--force` (re-seed)
- Generated 67,829 events across 911 days (Jan 2023 – Jun 2025)
- Added `/api/events/bulk` backend endpoint — single query returns all matching events, replacing 135+ paginated requests that were overwhelming SQLite
- Health check timeout increased from 3s to 10s to accommodate bulk queries

---

## Medium Priority

### ~~4. Data Source Wizard — SQL Server / Azure SQL~~ DONE
- **SQL Server connector fully implemented** with two auth modes:
  - SQL Authentication (username/password)
  - Azure AD Service Principal (tenant_id, client_id, client_secret)
- Test connection endpoint validates connectivity and schema before import
- Full import pipeline: connect → validate columns → import events → generate tiles
- Works with Azure SQL Database (tested with `onemap.database.windows.net`)

**Remaining connectors (still "Coming Soon"):**
- PostgreSQL, MySQL, Oracle — would need async DB drivers (asyncpg, aiomysql) or sync with connection pooling
- REST API — would need a polling/webhook scheduler
- SFTP — would need paramiko for file retrieval on a schedule

### 5. Map Performance at Scale — PARTIALLY DONE
- `useMapEvents` now uses `/api/events/bulk` (single request) instead of 135+ paginated requests — handles 67k events
- **Server-side clustering implemented** for timelapse: `/api/events/clusters` and `/api/events/clusters/timelapse` endpoints use geohash-based grouping
- Vector tiles generated via `generate_tiles.py` for unfiltered view — MapLibre renders tiles directly, no JSON parsing
- When filters are active, falls back to server-side clustering (accurate counts per filter)
- Timelapse pre-fetches all snapshots before playback — smooth animation with no per-frame latency

**Remaining:**
- Seed script profiles for testing at 250k/500k/1M events (`--profile medium/large/stress`)
- Benchmark and tune for larger datasets

### ~~6. Event Deletion Cascade~~ DONE
- Delete endpoint now cascade-deletes events AND tiles when a source is removed
- Added `TileSet` model to track tile files in database
- Tiles are self-describing via embedded metadata (data_source_id, name, event_count, created_at)
- On startup, `sync_tiles_with_database()` reconciles disk tiles with DB:
  - Registers any tiles found on disk but not in DB
  - Removes stale DB records for missing files
  - Deletes orphaned tile files (tiles for non-existent sources)

### ~~7. Shared Data Cache Between Map and Table Views~~ DONE
- Unified into single `useSharedEvents()` hook with simple query key `['sharedEvents']`
- Both Map and Table views share the same cache entry — switching views is instant
- Fetches ALL events once via `/api/events/bulk?include_disabled=true`
- Client-side filtering by bounds (for table) and enabled sources (for toggle)
- `refetchOnMount: false` and `refetchOnWindowFocus: false` prevent redundant fetches
- 10-minute stale time — data only changes on upload/delete which invalidates cache
- Toggle source on/off is now instant (client-side filter, no network request)

### 8. Filter UX Refinements — PARTIALLY DONE
- Entity/event type filters: toggling the last one OFF clears the filter (shows all) — this is unintuitive, should probably prevent deselecting the last item or show a "nothing selected" empty state
- ~~Drug filter: the "Clear" button label could be confusing since clearing means "show all", not "hide all"~~ Fixed
- ~~Need a way to quickly toggle off all drugs~~ Fixed: Added "None" / "All" / "Only these" buttons
  - "None" → sets special `['__NONE__']` filter that hides all drugs
  - "All" → clears filter (shows all drugs)
  - "Only these" → filters to only drugs matching current search text

---

## Low Priority / Nice-to-Have

### 9. Upload Validation Feedback
- CSV upload skips rows that fail to parse silently — should report how many rows were skipped and why
- SQLite upload reads entire file into memory — should stream for large files
- No file size limit enforced

### 10. Testing
- No frontend tests
- No backend tests beyond what pytest scaffolding exists
- Key areas to test: upload endpoints (valid/invalid files, missing columns), filter combinations, cluster property aggregation

### 11. AKS Deployment via aks-script-template (See DEPLOY_PLAN.md)
- Deploy to Azure Kubernetes Service
- Will need Dockerfiles for both frontend (nginx + static build) and backend (uvicorn)
- Swap SQLite for PostgreSQL (or mount a persistent volume) for multi-replica support
- Configure production CORS (replace localhost origins with real domain)
- Add Kubernetes manifests or Helm chart: deployments, services, ingress, secrets for DB connection
- No authentication or multi-tenancy yet (tenant selector in sidebar is cosmetic)

### 12. Claude Code GitHub Action for PR Reviews
- Add Claude Code as an automated PR reviewer: https://code.claude.com/docs/en/github-actions
- Set up `.github/workflows/claude-review.yml` to trigger on pull requests
- Showcase Claude reviewing code changes, catching bugs, and suggesting improvements on this repo
- Requires adding `ANTHROPIC_API_KEY` as a repository secret

### 13. Accessibility
- Map is not keyboard-navigable
- Legend and filter toggles lack proper ARIA labels
- Color-only differentiation for entity types — needs secondary indicators (shape, pattern) for colorblind users




---

## New Items

### 14. Drug Filter "All Off" Toggle
- Currently no way to quickly hide all drugs at once
- Need a "Select None" or "Clear All" button that turns all drug toggles OFF
- Inverse of current behavior where empty = all shown

### ~~15. Data Source Tile Management~~ DONE
- **Automatic tile generation**: When a data source is added, tiles are generated automatically in background thread
- **Automatic tile cleanup**: When a source is deleted, its events AND tiles are cascade-deleted
- **Database tracking**: `tile_sets` table tracks all tile files with metadata (path, event_count, file_size, timestamps)
- **Self-describing tiles**: Custom metadata embedded in .mbtiles files (data_source_id, data_source_name, event_count, created_at, generator)
- **Startup sync**: `sync_tiles_with_database()` on startup reconciles disk tiles with DB, cleans orphans
- **Manual regeneration**: `/api/sources/{id}/regenerate-tiles` endpoint available
- **Status tracking**: Source status reflects tile state (pending → generating → ready | error)

### 16. Swap SQLite for Azure Database (Pre-AKS Requirement)
- SQLite won't work in K8s: pods are ephemeral, can't share file between replicas
- **Option A (Recommended):** Azure Database for PostgreSQL Flexible Server
  - Managed service, automatic backups, private endpoint from AKS
  - Add `psycopg2-binary` to backend dependencies
  - Update `database.py` to read `DATABASE_URL` from env var
- **Option B:** Azure Cosmos DB (if we want NoSQL flexibility later)
- **Migration steps:**
  1. Add `DATABASE_URL` env var support in `database.py` (detect postgres vs sqlite)
  2. Add `psycopg2-binary` to `pyproject.toml`
  3. Test locally with Docker PostgreSQL before deploying
  4. Run `seed.py` against Azure DB once provisioned

### ~~17. Data Source State Machine & Tile Generation~~ DONE
- **Problem**: Toggling sources was slow (25s delay), tiles didn't auto-generate, no feedback to user
- **Solution**: State machine + auto-generate tiles + client-side toggle filtering

**States:**
- `pending` - just created, no tiles yet
- `generating` - tile generation in progress (animated blue dot in UI)
- `ready` - tiles available for map (green dot)
- `error` - generation failed (red dot with message)

**Implementation (all complete):**
- [x] Add `status` column to data_sources table
- [x] Add `status_message` column for error details
- [x] Backend: After data import, kick off tile generation in background thread
- [x] Backend: Background task generates tiles, updates status to `ready` or `error`
- [x] Backend: `/api/sources/{id}/regenerate-tiles` endpoint for manual regeneration
- [x] Frontend: Show status indicator on each data source (color-coded dot, status text)
- [x] Frontend: Use tiles when single source enabled + ready + no content filters
- [x] **Hybrid tile+overlay mode**: When multiple sources enabled, largest source uses tiles, smaller sources rendered as GeoJSON overlay
- [x] **Instant toggle**: Source enable/disable is instant via client-side filtering (no network request)
- [x] **TileSet database tracking**: `tile_sets` table with cascade delete
- [x] **Self-describing tiles**: Metadata embedded in .mbtiles files
- [x] **Orphan cleanup**: Startup sync removes stale tiles/records

**Tile architecture:**
- Each source has tiles at `tiles/{source_id}/events.mbtiles`
- Tiles generated via tippecanoe (Docker) with clustering config
- Single-source unfiltered: uses pre-generated vector tiles (fast)
- Multi-source: hybrid mode — tiles from largest + GeoJSON overlay for rest
- Filtered views: server-side clustering (accurate counts per filter)

### ~~18. Dev Scripts for Start/Stop/Restart (Claude-Friendly)~~ DONE
- PowerShell script at `/scripts/dev.ps1` with commands: `start`, `stop`, `restart`, `status`, `logs`
- **Port-based detection**: Finds processes by which port they're listening on (8000 for backend, 5173 for frontend) — more reliable than PID tracking since Python shows as "python" regardless of script
- **Auto-cleanup**: `start` and `restart` automatically kill any existing process on the port before starting new one
- **Process tree kill**: Stops child processes (uvicorn spawns reloader + worker, npm spawns node)
- **Logging**: Each start creates timestamped log file in `/scripts/logs/`, `logs` command tails them
- **Status display**: Shows RUNNING/STOPPED, PIDs, URLs, and log paths
- Usage: `.\scripts\dev.ps1 start`, `.\scripts\dev.ps1 stop backend`, `.\scripts\dev.ps1 restart frontend`

### 19. Delete Confirmation UX Fix — DONE
- Fixed issue where delete confirmation button couldn't be clicked (onBlur was resetting state)
- Now uses 3-second timeout auto-reset instead of onBlur
- First click shows checkmark icon, second click within 3s confirms delete

---

## Remaining Work

### Frontend Polish
- [ ] Loading indicator during tile switch / large data fetch
- [ ] "Preparing map data..." overlay when source is in 'generating' state
- [x] Auto-poll for status updates when a source is generating (5s interval, only while generating)

### Backend Connectors
- [ ] PostgreSQL connector (asyncpg driver)
- [ ] MySQL connector (aiomysql driver)
- [ ] REST API connector (polling/webhook scheduler)
- [ ] SFTP connector (paramiko for scheduled file retrieval)

### Production Readiness
- [ ] Swap SQLite for PostgreSQL/Azure SQL for K8s deployment
- [ ] Add authentication/authorization
- [ ] Rate limiting on API endpoints
- [ ] Frontend and backend tests