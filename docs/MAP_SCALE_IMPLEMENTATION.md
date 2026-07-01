# Map Performance at Scale - Vector Tile Implementation

Scale OneMap from 67k events to 500k-1M+ events using proper vector tile architecture.

---

## Architecture Decision

**Hybrid approach:**
- **Unfiltered view** → Vector tiles (instant, pre-computed clusters)
- **Filtered view** → Server-side clustering via API (1-3 sec, accurate counts)

| View | Method | Performance | Accuracy |
|------|--------|-------------|----------|
| Default (no filters) | Vector tiles | Instant | 100% |
| With filters | Server-side clustering | 1-3 sec | 100% |

This gives us the best of both worlds: instant performance for browsing, accurate counts when filtering.

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                        BUILD TIME                           │
├─────────────────────────────────────────────────────────────┤
│  SQLite DB  →  GeoJSON export  →  tippecanoe  →  .mbtiles  │
└─────────────────────────────────────────────────────────────┘
                                                      │
                                                      ▼
┌─────────────────────────────────────────────────────────────┐
│                        RUNTIME                              │
├─────────────────────────────────────────────────────────────┤
│  Frontend  →  /tiles/{z}/{x}/{y}.pbf  →  .mbtiles file     │
│             (MapLibre requests tiles)   (served by FastAPI) │
└─────────────────────────────────────────────────────────────┘
```

**Key tools:**
- **tippecanoe** - Mapbox's tile generator (handles clustering, simplification, zoom levels)
- **.mbtiles** - SQLite-based tile storage format (single file, easy to serve)
- **MapLibre GL** - Already in use, native vector tile support

---

## Phase 1: Seed Script Profiles + Separate Databases

*(Same as before - generates test data at different scales)*

### File: `backend/app/seed.py`

```python
PROFILES = {
    "demo":   {"target": 70000,   "start": "2023-01-01", "end": "2025-06-30", "growth": 2.0},
    "medium": {"target": 250000,  "start": "2022-01-01", "end": "2025-06-30", "growth": 2.2},
    "large":  {"target": 500000,  "start": "2021-01-01", "end": "2025-06-30", "growth": 2.5},
    "stress": {"target": 1000000, "start": "2020-01-01", "end": "2025-06-30", "growth": 2.8},
}
```

**Location scaling per profile:**

| Profile | Manufacturers | Distributors | Dispensers | Geographic Scope |
|---------|---------------|--------------|------------|------------------|
| demo    | 21            | 15           | 50         | US only |
| medium  | 35            | 25           | 120        | US + Canada + Mexico |
| large   | 60            | 45           | 250        | + Western Europe |
| stress  | 100           | 80           | 500        | + Asia Pacific, South America |

**CLI:**
```bash
python -m app.seed --profile large --db onemap-large.db
```

---

## Phase 2: Tile Generation Pipeline

### New file: `backend/scripts/generate_tiles.py`

```python
"""
Export events to GeoJSON and generate vector tiles using tippecanoe.

Usage:
    python -m scripts.generate_tiles --db onemap.db --output tiles/onemap.mbtiles
"""
import argparse
import json
import subprocess
import tempfile
from pathlib import Path

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.models import DrugEvent
from app.database import Base


def export_geojson(db_path: str, output_path: str):
    """Export all events to GeoJSON FeatureCollection."""
    engine = create_engine(f"sqlite:///{db_path}")
    Session = sessionmaker(bind=engine)
    db = Session()

    events = db.query(DrugEvent).all()

    features = []
    for e in events:
        features.append({
            "type": "Feature",
            "geometry": {
                "type": "Point",
                "coordinates": [e.longitude, e.latitude]
            },
            "properties": {
                "id": e.id,
                "entity_type": e.entity_type,
                "event_type": e.event_type,
                "event_date": e.event_date,
                "drug_name": e.drug_name,
                "quantity": e.quantity or 1,
            }
        })

    geojson = {"type": "FeatureCollection", "features": features}

    with open(output_path, "w") as f:
        json.dump(geojson, f)

    print(f"Exported {len(features)} events to {output_path}")
    return output_path


def generate_tiles(geojson_path: str, output_path: str):
    """Run tippecanoe to generate .mbtiles from GeoJSON."""
    cmd = [
        "tippecanoe",
        "-o", output_path,
        "-z", "14",              # Max zoom level (individual points)
        "-Z", "0",               # Min zoom level
        "--cluster-distance=50", # Cluster points within 50px
        "--cluster-densest-as-needed",
        "--accumulate-attribute=quantity:sum",  # Sum quantities in clusters
        "--force",               # Overwrite existing
        "--layer=events",
        geojson_path
    ]

    print(f"Running: {' '.join(cmd)}")
    subprocess.run(cmd, check=True)
    print(f"Generated tiles: {output_path}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--db", default="onemap.db", help="Source database")
    parser.add_argument("--output", default="tiles/onemap.mbtiles", help="Output .mbtiles file")
    args = parser.parse_args()

    Path(args.output).parent.mkdir(parents=True, exist_ok=True)

    with tempfile.NamedTemporaryFile(suffix=".geojson", delete=False) as tmp:
        geojson_path = tmp.name

    try:
        export_geojson(args.db, geojson_path)
        generate_tiles(geojson_path, args.output)
    finally:
        Path(geojson_path).unlink(missing_ok=True)


if __name__ == "__main__":
    main()
```

### Tippecanoe installation

```bash
# macOS
brew install tippecanoe

# Ubuntu/Debian
sudo apt-get install tippecanoe

# Windows (WSL required)
# Install in WSL, or use Docker: docker run -v $(pwd):/data tippecanoe/tippecanoe
```

---

## Phase 3: Tile Server Endpoint

### File: `backend/app/routers/tiles.py` (NEW)

```python
"""Serve vector tiles from .mbtiles file."""
import sqlite3
from pathlib import Path
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

router = APIRouter(prefix="/api/tiles", tags=["tiles"])

# Path to .mbtiles file (configurable via env var)
MBTILES_PATH = Path("tiles/onemap.mbtiles")


def get_tile(z: int, x: int, y: int) -> bytes | None:
    """Fetch a single tile from the .mbtiles file."""
    if not MBTILES_PATH.exists():
        return None

    # MBTiles uses TMS y-coordinate (flipped)
    tms_y = (1 << z) - 1 - y

    conn = sqlite3.connect(MBTILES_PATH)
    cursor = conn.cursor()
    cursor.execute(
        "SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?",
        (z, x, tms_y)
    )
    row = cursor.fetchone()
    conn.close()

    return row[0] if row else None


@router.get("/{z}/{x}/{y}.pbf")
def serve_tile(z: int, x: int, y: int):
    """Serve a vector tile."""
    tile_data = get_tile(z, x, y)

    if tile_data is None:
        raise HTTPException(status_code=404, detail="Tile not found")

    return Response(
        content=tile_data,
        media_type="application/x-protobuf",
        headers={
            "Content-Encoding": "gzip",  # tippecanoe gzips tiles by default
            "Cache-Control": "public, max-age=86400",  # Cache 24h
        }
    )


@router.get("/metadata")
def tile_metadata():
    """Return tile metadata (bounds, zoom levels, etc.)."""
    if not MBTILES_PATH.exists():
        raise HTTPException(status_code=404, detail="Tiles not generated")

    conn = sqlite3.connect(MBTILES_PATH)
    cursor = conn.cursor()
    cursor.execute("SELECT name, value FROM metadata")
    metadata = dict(cursor.fetchall())
    conn.close()

    return metadata
```

### Register router in `backend/app/main.py`

```python
from app.routers import tiles

app.include_router(tiles.router)
```

---

## Phase 4: Frontend Vector Tile Integration

### File: `frontend/src/components/map/MapView.tsx`

Replace GeoJSON source with vector tile source:

```typescript
// OLD: GeoJSON source (remove this)
map.current!.addSource('events', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
    cluster: true,
    // ...
});

// NEW: Vector tile source
map.current!.addSource('events', {
    type: 'vector',
    tiles: ['http://localhost:8000/api/tiles/{z}/{x}/{y}.pbf'],
    minzoom: 0,
    maxzoom: 14,
});

// Cluster layer (tippecanoe adds 'cluster' and 'point_count' properties)
map.current!.addLayer({
    id: 'clusters',
    type: 'circle',
    source: 'events',
    'source-layer': 'events',
    filter: ['has', 'point_count'],
    paint: {
        'circle-color': [
            'case',
            ['>=', ['get', 'manufacturer_count'], ['get', 'pharmacy_count']],
            '#3B82F6',
            '#10B981',
        ],
        'circle-radius': [
            'step', ['get', 'point_count'],
            15, 10,
            20, 50,
            25, 100,
            30
        ],
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff',
    },
});

// Individual points (at high zoom)
map.current!.addLayer({
    id: 'unclustered-point',
    type: 'circle',
    source: 'events',
    'source-layer': 'events',
    filter: ['!', ['has', 'point_count']],
    paint: {
        'circle-color': [
            'match', ['get', 'entity_type'],
            'manufacturer', '#3B82F6',
            'distributor', '#F59E0B',
            'pharmacy', '#10B981',
            'hospital', '#EF4444',
            '#6366F1'
        ],
        'circle-radius': 8,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff',
    },
});
```

### Remove heavy client-side code

With vector tiles, we can remove:
- `useMapEvents()` hook (no more fetching all events)
- GeoJSON feature building
- Client-side clustering logic
- Most of the timelapse filtering code

---

## Phase 5: Server-Side Clustering for Filtered Views

When user applies filters, switch from tiles to server-computed clusters.

### File: `backend/app/routers/events.py`

```python
import pygeohash as pgh

# Zoom level → geohash precision (higher = more granular)
ZOOM_TO_PRECISION = {
    0: 1, 1: 1, 2: 2, 3: 2, 4: 3, 5: 3,
    6: 4, 7: 4, 8: 5, 9: 5, 10: 6, 11: 6,
    12: 7, 13: 7, 14: 8,
}

@router.get("/clusters")
def get_clusters(
    zoom: int = Query(..., ge=0, le=20),
    bounds: str = Query(...),  # sw_lat,sw_lng,ne_lat,ne_lng
    entity_type: Optional[str] = None,
    event_type: Optional[str] = None,
    drug_name: Optional[str] = None,
    manufacturer: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
):
    """Server-side clustering for filtered views. Returns accurate counts."""
    sw_lat, sw_lng, ne_lat, ne_lng = map(float, bounds.split(","))

    query = db.query(DrugEvent).filter(
        DrugEvent.latitude.between(sw_lat, ne_lat),
        DrugEvent.longitude.between(sw_lng, ne_lng),
    )

    # Apply filters
    if entity_type:
        query = query.filter(DrugEvent.entity_type.in_(entity_type.split(",")))
    if event_type:
        query = query.filter(DrugEvent.event_type.in_(event_type.split(",")))
    if drug_name:
        query = query.filter(DrugEvent.drug_name.in_(drug_name.split(",")))
    if manufacturer:
        query = query.filter(DrugEvent.manufacturer.in_(manufacturer.split(",")))
    if date_from:
        query = query.filter(DrugEvent.event_date >= date_from)
    if date_to:
        query = query.filter(DrugEvent.event_date <= date_to)

    # At zoom 14+, return individual points
    if zoom >= 14:
        events = query.limit(5000).all()
        return {
            "clusters": [],
            "points": [
                {
                    "id": e.id,
                    "lat": e.latitude,
                    "lng": e.longitude,
                    "entity_type": e.entity_type,
                    "event_date": e.event_date,
                    "quantity": e.quantity,
                    "drug_name": e.drug_name,
                }
                for e in events
            ],
        }

    # Cluster by geohash
    precision = ZOOM_TO_PRECISION.get(zoom, 5)
    events = query.all()

    clusters = {}
    for e in events:
        gh = pgh.encode(e.latitude, e.longitude, precision=precision)
        if gh not in clusters:
            lat, lng = pgh.decode(gh)
            clusters[gh] = {
                "lat": lat, "lng": lng, "count": 0,
                "manufacturer_count": 0, "distributor_count": 0,
                "pharmacy_count": 0, "hospital_count": 0,
                "total_quantity": 0,
            }
        c = clusters[gh]
        c["count"] += 1
        c[f"{e.entity_type}_count"] += 1
        c["total_quantity"] += e.quantity or 0

    return {
        "clusters": list(clusters.values()),
        "points": [],
    }
```

### Frontend: Switch between tiles and API

```typescript
// In MapView.tsx
const hasFilters = entityTypes.length < 4 || eventTypes.length < 4 ||
                   drugNames.length > 0 || dateFrom || dateTo;

// Use tiles for unfiltered, API for filtered
const { data: clusterData } = useQuery({
    queryKey: ['clusters', zoom, bounds, filters],
    queryFn: () => fetchClusters(zoom, bounds, filters),
    enabled: hasFilters,  // Only fetch when filters active
    staleTime: 30_000,    // Cache 30 seconds
});

useEffect(() => {
    if (!mapLoaded) return;

    if (hasFilters && clusterData) {
        // Hide tile layers, show API cluster layer
        map.current.setLayoutProperty('tile-clusters', 'visibility', 'none');
        updateApiClusterLayer(clusterData);
    } else {
        // Show tile layers, hide API layer
        map.current.setLayoutProperty('tile-clusters', 'visibility', 'visible');
        clearApiClusterLayer();
    }
}, [hasFilters, clusterData, mapLoaded]);
```

---

## Phase 6: Timelapse

Since filtered views use server-side clustering, timelapse uses the same approach:

### Pre-computed timelapse snapshots

Generate time-sliced tilesets at build time (after data import):
```
tiles/{data_source_id}/
  events.mbtiles           # All data (unfiltered view)
  timelapse/
    2023-01.mbtiles        # Events up to Jan 2023
    2023-04.mbtiles        # Events up to Apr 2023
    ...
```

**During timelapse playback:**
- No filters → swap tileset each frame (instant)
- With filters → use server-side clustering endpoint with date_to parameter

### Tile generation with progress UI

```python
# In generate_tiles.py - emit progress events
def generate_timelapse_tiles(db_path: str, output_dir: str, on_progress=None):
    """Generate monthly snapshot tilesets."""
    # Get date range from DB
    min_date, max_date = get_date_range(db_path)

    months = list(month_range(min_date, max_date))
    total = len(months)

    for i, month_end in enumerate(months):
        if on_progress:
            on_progress(i / total, f"Generating {month_end.strftime('%Y-%m')}")

        # Export events up to this month
        export_geojson_filtered(db_path, tmp_path, date_to=month_end)

        # Generate tiles
        output = f"{output_dir}/{month_end.strftime('%Y-%m')}.mbtiles"
        run_tippecanoe(tmp_path, output)

    if on_progress:
        on_progress(1.0, "Complete")
```

### UI progress indicator

After data import:
```
┌─────────────────────────────────────────────────┐
│  Generating map tiles...                        │
│                                                 │
│  Step 1/2: Main tileset                         │
│  ████████████████████████████  100%            │
│                                                 │
│  Step 2/2: Timelapse snapshots                  │
│  ████████████░░░░░░░░░░░░░░░░  42%             │
│  Generating 2024-03...                          │
│                                                 │
│  Estimated time remaining: ~3 minutes           │
└─────────────────────────────────────────────────┘
```

---

## File Summary

| File | Phase | Type | Description |
|------|-------|------|-------------|
| `backend/app/seed.py` | 1 | Modify | Add PROFILES, --profile, --db args, extended entities |
| `backend/scripts/generate_tiles.py` | 2 | New | Export GeoJSON, run tippecanoe, generate timelapse |
| `backend/app/routers/tiles.py` | 3 | New | Serve .mbtiles tiles, per-datasource paths |
| `backend/app/routers/events.py` | 5 | Modify | Add /clusters endpoint for filtered views |
| `backend/app/cache.py` | 7 | New | Redis caching utilities |
| `backend/app/main.py` | 3 | Modify | Register tiles router |
| `backend/Dockerfile` | 2 | Modify | Add tippecanoe to container |
| `docker-compose.yml` | 7 | Modify | Add Redis service |
| `frontend/src/components/map/MapView.tsx` | 4, 5, 6 | Modify | Vector tile source, hybrid tile/API rendering |
| `frontend/src/components/timeline/TimeSlider.tsx` | 6 | Modify | Timelapse with tile swapping |
| `frontend/src/api/client.ts` | 4 | Modify | Add useMapClusters, keep useMapEvents for fallback |
| `frontend/src/api/useMapClusters.ts` | 5 | New | Hook for server-side clusters |

---

## Build & Deploy Workflow

```bash
# 1. Generate test data
python -m app.seed --profile large --db onemap-large.db

# 2. Generate tiles via Docker (tippecanoe)
docker run --rm -v $(pwd):/data osgeo/gdal:alpine-small-latest \
    tippecanoe -o /data/tiles/1/events.mbtiles \
    -z14 -Z0 --cluster-distance=50 --force \
    /data/tmp/events.geojson

# Or use the Python wrapper script (handles Docker internally):
python -m scripts.generate_tiles --db onemap-large.db --data-source-id 1

# 3. Start server
uvicorn app.main:app --reload
```

### Dockerfile addition for tippecanoe

```dockerfile
# In backend Dockerfile
FROM python:3.11-slim

# Install tippecanoe
RUN apt-get update && apt-get install -y \
    build-essential libsqlite3-dev zlib1g-dev \
    && git clone https://github.com/mapbox/tippecanoe.git \
    && cd tippecanoe && make -j && make install \
    && cd .. && rm -rf tippecanoe \
    && apt-get remove -y build-essential && apt-get autoremove -y

# ... rest of Dockerfile
```

---

## Multi-Dataset Architecture

Each data source gets its own tile directory:

```
tiles/
  {data_source_id}/
    events.mbtiles
    timelapse/
      2023-01.mbtiles
      2023-04.mbtiles
      ...
```

**Tile endpoint:**
```
/api/tiles/{data_source_id}/{z}/{x}/{y}.pbf
/api/tiles/{data_source_id}/timelapse/{date}/{z}/{x}/{y}.pbf
```

**After data import flow:**
1. User uploads data → new data source created
2. Backend queues tile generation job (Docker/tippecanoe)
3. UI shows progress indicator
4. Data source marked `tiles_ready: true` when complete
5. Map loads tiles for active data source

---

## Decisions Made

| Question | Decision |
|----------|----------|
| Filtered views | Server-side clustering (accurate counts, 1-3 sec latency) |
| Unfiltered views | Vector tiles (instant) |
| Timelapse | Pre-generated snapshots for unfiltered, API for filtered |
| Tile regeneration | Automatic after data import, with progress UI |
| Tippecanoe | Docker container (for Windows compat + deployment) |
| Multi-dataset | Separate tile directories per data source |

---

## Phase 7: Redis Caching for Filtered Views

Server-side clustering is expensive (1-3 sec). Redis caches results so repeated requests are instant.

### File: `backend/app/cache.py` (NEW)

```python
import redis
import json
import hashlib
from typing import Optional
import os

redis_client = redis.Redis.from_url(
    os.getenv("REDIS_URL", "redis://localhost:6379")
)

def cache_key(prefix: str, **params) -> str:
    """Generate deterministic cache key from params."""
    param_str = json.dumps(params, sort_keys=True)
    param_hash = hashlib.md5(param_str.encode()).hexdigest()[:12]
    return f"{prefix}:{param_hash}"

def get_cached(key: str) -> Optional[dict]:
    """Get from cache, returns None on miss."""
    try:
        data = redis_client.get(key)
        return json.loads(data) if data else None
    except redis.ConnectionError:
        return None  # Graceful fallback if Redis is down

def set_cached(key: str, data: dict, ttl_seconds: int = 300):
    """Store in cache with TTL (default 5 min)."""
    try:
        redis_client.setex(key, ttl_seconds, json.dumps(data))
    except redis.ConnectionError:
        pass  # Graceful fallback

def invalidate_pattern(pattern: str):
    """Delete all keys matching pattern (e.g., 'clusters:ds1:*')."""
    try:
        for key in redis_client.scan_iter(match=pattern):
            redis_client.delete(key)
    except redis.ConnectionError:
        pass
```

### Update clusters endpoint

```python
# In events.py
from ..cache import cache_key, get_cached, set_cached

@router.get("/clusters")
def get_clusters(
    zoom: int,
    bounds: str,
    data_source_id: int,
    # ... other params
):
    # Build cache key
    key = cache_key("clusters",
        ds=data_source_id, zoom=zoom, bounds=bounds,
        entity_type=entity_type, event_type=event_type,
        drug_name=drug_name, date_from=date_from, date_to=date_to
    )

    # Check cache
    cached = get_cached(key)
    if cached:
        return cached  # ~50ms

    # Cache miss - compute
    result = compute_clusters(...)  # ~2 sec

    # Store with 5 min TTL
    set_cached(key, result, ttl_seconds=300)

    return result
```

### Cache invalidation on data change

```python
# When data source is updated/re-imported
from ..cache import invalidate_pattern

def on_data_source_updated(data_source_id: int):
    # Clear all cached clusters for this data source
    invalidate_pattern(f"clusters:*ds={data_source_id}*")

    # Trigger tile regeneration
    queue_tile_generation(data_source_id)
```

### Docker Compose

```yaml
services:
  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
    command: redis-server --appendonly yes  # Persist to disk

  backend:
    depends_on:
      - redis
    environment:
      - REDIS_URL=redis://redis:6379

volumes:
  redis_data:
```

---

## Decisions Made

| Question | Decision |
|----------|----------|
| Filtered views | Server-side clustering (accurate counts, 1-3 sec) |
| Unfiltered views | Vector tiles (instant) |
| Timelapse tiles | Adaptive: daily (last month), weekly (last year), monthly (older) |
| Tile regeneration | Automatic after data import, with progress UI |
| Tippecanoe | Docker container |
| Multi-dataset | Separate tile directories per data source |
| Caching | Redis with 5 min TTL, graceful fallback if down |
| Cache invalidation | Clear on data source update, pattern-based delete |

---

## Remaining Architectural Concerns

### 1. Click Interactions

**Problem:** With vector tiles, clicking a cluster doesn't give us the underlying events - tiles only store aggregate data.

**Current behavior:** Click cluster → panel shows all events in that cluster

**Solution:** On cluster click, fetch events via API:
```typescript
// User clicks cluster at [lat, lng] with count=500
const events = await fetch(`/api/events/bulk?bounds=${clusterBounds}&limit=500`);
```

This adds a network request on click, but it's only when the user explicitly wants details.

---

### 2. Heatmap Mode

**Current:** App has a heatmap toggle. Uses `/api/events/heatmap` endpoint.

**With tiles:** Two options:
- **A) Same tiles, different layer style** - Render tile data as heatmap instead of circles
- **B) Separate heatmap tiles** - Generate heatmap-specific tiles with aggregated weights

**Recommendation:** Option A. MapLibre can render the same vector source as a heatmap layer. No extra tiles needed.

```typescript
map.addLayer({
    id: 'heatmap-layer',
    type: 'heatmap',
    source: 'events',  // Same tile source
    'source-layer': 'events',
    paint: {
        'heatmap-weight': ['get', 'quantity'],
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 2, 14, 20],
    }
});
```

---

### 3. Table View

**Current:** Table shows paginated events from `/api/events` endpoint.

**Impact:** None. Table view continues using existing API - tiles are only for map rendering.

---

### 4. Data Source Switching

**When user switches data source:**
1. Update tile URL to new data source ID
2. Clear React Query cache for map data
3. Redis cache is already per-data-source (no action needed)

```typescript
// Frontend
const { activeDataSourceId } = useDataSourceStore();

// Tile URL changes automatically
const tileUrl = `http://localhost:8000/api/tiles/${activeDataSourceId}/{z}/{x}/{y}.pbf`;
```

---

### 5. Error States

| Scenario | Handling |
|----------|----------|
| Tiles not generated yet | Show loading state, disable map until `tiles_ready: true` |
| Tile generation fails | Show error, allow retry, fall back to API-only mode |
| Redis down | Graceful fallback - just slower (no cache) |
| Tippecanoe fails | Log error, notify user, keep old tiles if they exist |

---

## Open Questions

None remaining - ready to implement.

If anything comes up during implementation, we can address it then.
