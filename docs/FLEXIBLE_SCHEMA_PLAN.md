# Flexible Schema & Column Mapping Plan

Replace the rigid pharma-specific schema with a generic, mappable data model that works with any geo-timestamped data source.

---

## Problem Statement

**Current state:**
- Schema has hardcoded pharma columns: `ndc_code`, `drug_name`, `manufacturer`, `entity_type`, etc.
- Data source connectors require exact column name matches
- Can't connect databases with different schemas
- `manufacturer` column is redundant (entity_type already captures this)

**Desired state:**
- Connect any database with lat/long/timestamp data
- User maps their columns to semantic field types
- System adapts UI based on what's mapped
- Same codebase works for pharma, logistics, IoT, fleet tracking, etc.

---

## Semantic Field Types

The system understands these field types, not specific column names:

| Field Type | Purpose | Required | UI Usage |
|------------|---------|----------|----------|
| `latitude` | Map Y position | **Yes** | Map marker placement |
| `longitude` | Map X position | **Yes** | Map marker placement |
| `timestamp` | When event occurred | **Yes** | Timeline slider, date filtering |
| `label` | Primary display name | No | Tooltips, list views, popups |
| `categories[]` | Grouping/classification (multi) | No | Color coding, filter chips per category |
| `quantity` | Numeric value | No | Aggregation, bubble sizes |
| `location_text` | Human-readable location | No | Detail views (city, state, address) |
| `identifier` | Unique ID / reference | No | Search, detail views, linking |

**Unmapped columns** → Stored in `raw_data` JSON, shown in detail panel

---

## New Database Schema

### Events Table (Simplified)

```sql
CREATE TABLE events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    data_source_id INTEGER NOT NULL,

    -- Required fields (always mapped)
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    event_date TEXT NOT NULL,  -- ISO 8601 format

    -- Optional semantic fields (populated if user maps them)
    label TEXT,
    quantity INTEGER,
    location_text TEXT,
    identifier TEXT,

    -- Categories stored as JSON array for flexibility
    -- e.g., ["In Transit", "Priority", "Midwest Region"]
    categories JSON,

    -- All original columns preserved
    raw_data JSON,

    FOREIGN KEY (data_source_id) REFERENCES data_sources(id)
);

CREATE INDEX idx_events_source ON events(data_source_id);
CREATE INDEX idx_events_date ON events(event_date);
CREATE INDEX idx_events_coords ON events(latitude, longitude);
```

### Column Mappings Table

```sql
CREATE TABLE column_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    data_source_id INTEGER NOT NULL,
    source_column TEXT NOT NULL,      -- Column name in user's data
    target_field TEXT NOT NULL,       -- Our semantic field type
    category_index INTEGER,           -- For categories: 0, 1, 2... (display order)
    category_label TEXT,              -- For categories: human-readable name for filter UI

    FOREIGN KEY (data_source_id) REFERENCES data_sources(id),
    UNIQUE(data_source_id, source_column)  -- Each source column mapped once
);

-- Example mappings for a source:
-- source_column: "lat"           target_field: "latitude"
-- source_column: "status"        target_field: "category"   category_index: 0  category_label: "Status"
-- source_column: "priority"      target_field: "category"   category_index: 1  category_label: "Priority"
-- source_column: "region"        target_field: "category"   category_index: 2  category_label: "Region"
```

### Data Sources Table (Unchanged)

```sql
CREATE TABLE data_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    source_type TEXT NOT NULL,        -- 'csv', 'sqlite', 'sqlserver', etc.
    connection_str TEXT,              -- Connection info (no passwords)
    enabled INTEGER DEFAULT 1,
    created_at TEXT NOT NULL
);
```

---

## Column Mapping Flow

### Step 1: Connect & Discover

User provides connection details → System queries table → Returns column list with sample data:

```json
{
  "columns": [
    {"name": "company_name", "type": "text", "sample": "Acme Corp"},
    {"name": "lat", "type": "real", "sample": 40.7128},
    {"name": "lng", "type": "real", "sample": -74.0060},
    {"name": "ship_date", "type": "text", "sample": "2024-01-15"},
    {"name": "product_sku", "type": "text", "sample": "ABC-123"},
    {"name": "units", "type": "integer", "sample": 500},
    {"name": "dest_city", "type": "text", "sample": "New York"}
  ],
  "row_count": 15420
}
```

### Step 2: Map Columns

User maps their columns to our semantic fields:

```
┌─────────────────────────────────────────────────────────┐
│  Map Your Columns                                       │
├─────────────────────────────────────────────────────────┤
│                                                         │
│  REQUIRED                                               │
│  ─────────                                              │
│  Latitude      [  lat           ▼]  ← dropdown         │
│  Longitude     [  lng           ▼]                     │
│  Date/Time     [  ship_date     ▼]                     │
│                                                         │
│  OPTIONAL                                               │
│  ─────────                                              │
│  Label         [  company_name  ▼]  (shown in popups)  │
│  Quantity      [  units         ▼]  (for aggregation)  │
│  Location Text [  dest_city     ▼]  (display only)     │
│  Identifier    [  product_sku   ▼]  (for search)       │
│                                                         │
│  CATEGORIES (for filtering - add as many as needed)    │
│  ───────────                                           │
│  [  status      ▼]  Label: [ Status     ]  [Remove]   │
│  [  priority    ▼]  Label: [ Priority   ]  [Remove]   │
│  [+ Add Category Filter]                               │
│                                                         │
│  Unmapped columns will be stored and shown in details  │
│                                                         │
│            [ Test Mapping ]  [ Import Data ]           │
└─────────────────────────────────────────────────────────┘
```

### Step 3: Import with Mapping

System reads source data and transforms each row:

```python
# User's row
{
    "company_name": "Acme",
    "lat": 40.7,
    "lng": -74.0,
    "ship_date": "2024-01-15",
    "status": "In Transit",
    "priority": "High",
    "units": 500,
    "dest_city": "New York",
    "product_sku": "ABC-123"
}

# Transformed using mapping
{
    "latitude": 40.7,           # from 'lat'
    "longitude": -74.0,         # from 'lng'
    "event_date": "2024-01-15", # from 'ship_date'
    "label": "Acme",            # from 'company_name'
    "quantity": 500,            # from 'units'
    "location_text": "New York",# from 'dest_city'
    "identifier": "ABC-123",    # from 'product_sku'
    "categories": [             # from mapped category columns
        "In Transit",           # index 0: 'status'
        "High"                  # index 1: 'priority'
    ],
    "raw_data": {...}           # all original columns preserved
}
```

---

## UI Adaptations

The frontend adapts based on what's mapped for each data source:

| If Mapped | UI Shows |
|-----------|----------|
| `categories[]` | Filter section per category, color-coded markers (first category), legend |
| `quantity` | Aggregation totals, variable marker sizes |
| `label` | Names in tooltips, list views |
| `location_text` | Location in detail panel |
| `identifier` | Search box, ID in details |

**If NOT mapped:**
- Feature simply doesn't appear
- No empty filter sections
- Graceful degradation

### Example: Minimal Mapping (lat/long/date only)

- Map shows markers at locations
- Timeline slider works
- Clicking marker shows raw_data in detail panel
- No filters (nothing to filter by)

### Example: Full Mapping (3 categories)

- Map shows colored markers by first category (e.g., Status)
- Filter sections for each category:
  - Status: [In Transit] [Delivered] [Pending]
  - Priority: [High] [Medium] [Low]
  - Region: [Northeast] [Southeast] [Midwest] [West]
- Timeline slider with quantity aggregation
- Rich tooltips with label
- Search by identifier

---

## API Changes

### New Endpoints

```
POST /api/sources/discover
  Body: {connection params}
  Returns: {columns: [...], row_count: N, sample_rows: [...]}

POST /api/sources/connect
  Body: {connection params, mappings: {latitude: "lat", ...}}
  Returns: {data_source_id, event_count}

GET /api/sources/{id}/mappings
  Returns: {mappings: {...}}
```

### Modified Endpoints

```
GET /api/events
  - Returns events with semantic fields
  - raw_data included for detail views

GET /api/events/stats
  - Aggregates by category if mapped
  - Falls back gracefully if no category

GET /api/ref/categories
  - Returns distinct category values for current data
  - Empty if no category mapped
```

---

## Migration Path

### Phase 1: Schema Migration
1. Create new `events` table with semantic fields
2. Create `column_mappings` table
3. Migrate existing data:
   - `drug_name` → `label`
   - `entity_type` → `category`
   - `event_type` → `secondary_category`
   - `ndc_code` → `identifier`
   - `quantity` → `quantity`
   - `city + state` → `location_text`
   - Everything → `raw_data`

### Phase 2: Backend Updates
1. Update models.py with new schema
2. Update sources.py with discover/mapping endpoints
3. Update events.py to use semantic fields
4. Update seed.py to generate semantic data

### Phase 3: Frontend Updates
1. Add column mapping step to wizard
2. Update filters to be dynamic (only show if mapped)
3. Update map markers to use `label`, `category`
4. Update detail panel to show raw_data

### Phase 4: Cleanup
1. Remove old pharma-specific code
2. Update tests
3. Update documentation

---

## Seed Data Strategy

For demos, seed script creates sample data with all fields mapped:

```python
# Seed generates generic supply chain events
{
    "latitude": 40.7128,
    "longitude": -74.0060,
    "event_date": "2024-06-15T10:30:00",
    "label": "Shipment #1234",
    "categories": ["In Transit", "Priority", "Northeast"],  # Status, Priority, Region
    "quantity": 150,
    "location_text": "New York, NY",
    "identifier": "SHIP-2024-001234",
    "raw_data": {
        "origin": "Los Angeles, CA",
        "destination": "New York, NY",
        "carrier": "FastFreight Inc",
        "weight_kg": 2500,
        "status": "In Transit",
        "priority": "Priority",
        "region": "Northeast"
    }
}
```

The seed also creates the column mappings for the demo data source:
```python
mappings = [
    {"source_column": "latitude", "target_field": "latitude"},
    {"source_column": "longitude", "target_field": "longitude"},
    {"source_column": "event_date", "target_field": "timestamp"},
    {"source_column": "label", "target_field": "label"},
    {"source_column": "quantity", "target_field": "quantity"},
    {"source_column": "location_text", "target_field": "location_text"},
    {"source_column": "identifier", "target_field": "identifier"},
    {"source_column": "status", "target_field": "category", "category_index": 0, "category_label": "Status"},
    {"source_column": "priority", "target_field": "category", "category_index": 1, "category_label": "Priority"},
    {"source_column": "region", "target_field": "category", "category_index": 2, "category_label": "Region"},
]
```

---

## Decisions

1. **Should mappings be editable after import?**
   - **Decision: Yes, reprocess data**
   - If user changes mapping, delete existing events for that source and re-import
   - Simpler than trying to remap in place

2. **How to handle date format variations?**
   - **Decision: Auto-detect + manual override**
   - Try common formats: ISO 8601, US (MM/DD/YYYY), EU (DD/MM/YYYY), Unix timestamp
   - Show detected format to user, let them correct if wrong

3. **Should we support computed fields?**
   - **Decision: No (V2 maybe)**
   - Keep it simple for now

4. **Multiple category levels?**
   - **Decision: Yes, use categories array**
   - Instead of `category` + `secondary_category`, use `categories[]`
   - User can map multiple columns to categories
   - Each becomes a filter dimension
   - Straightforward to implement, good value for users

---

## Summary

| Before | After |
|--------|-------|
| 13 hardcoded columns | 6 semantic fields + categories[] + raw_data |
| Exact column name match required | User maps columns in wizard |
| Pharma-only | Any geo-timestamped data |
| Rigid filters (entity type, event type) | Dynamic filters based on mapped categories |
| One schema fits all sources | Per-source mappings stored in DB |
| Fixed 2 filter dimensions | N filter dimensions (user adds as needed) |

This makes OneMap a generic geospatial event visualization platform rather than a pharma-specific tool.

---

## Implementation Checklist

- [ ] **Phase 1: Schema**
  - [ ] Create new events table with semantic fields
  - [ ] Create column_mappings table
  - [ ] Write migration script for existing data
  - [ ] Update SQLAlchemy models

- [ ] **Phase 2: Backend**
  - [ ] Add `/api/sources/discover` endpoint (returns columns + samples)
  - [ ] Update `/api/sources/connect/*` to accept mappings
  - [ ] Add `/api/sources/{id}/mappings` endpoint
  - [ ] Add `/api/sources/{id}/reimport` endpoint (for remapping)
  - [ ] Update events endpoints to use semantic fields
  - [ ] Add date format auto-detection

- [ ] **Phase 3: Frontend**
  - [ ] Add column mapping step to wizard
  - [ ] Build dynamic category filter component
  - [ ] Update map markers to use label/categories
  - [ ] Update detail panel for raw_data display
  - [ ] Add "Edit Mapping" option to data source menu

- [ ] **Phase 4: Polish**
  - [ ] Update seed script for new schema
  - [ ] Remove old pharma-specific code
  - [ ] Test with various data formats
  - [ ] Update documentation
