from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session
from sqlalchemy import func
from typing import List, Optional

import pygeohash as pgh

from ..database import get_db
from ..models import DrugEvent, DataSource
from .. import schemas
from ..cache import get_redis, cache_key


# Geohash precision based on zoom level
# Higher precision = smaller grid cells = more clusters
ZOOM_TO_PRECISION = {
    0: 1, 1: 1, 2: 2, 3: 2, 4: 3, 5: 3,
    6: 4, 7: 4, 8: 5, 9: 5, 10: 6, 11: 6,
    12: 7, 13: 7, 14: 8, 15: 8, 16: 9, 17: 9, 18: 9,
}

# Zoom threshold above which we return individual points
POINT_ZOOM_THRESHOLD = 14

router = APIRouter(prefix="/api/events", tags=["events"])


@router.get("", response_model=schemas.EventsResponse)
def list_events(
    page: int = Query(1, ge=1),
    per_page: int = Query(50, ge=1, le=5000),
    entity_type: Optional[str] = None,
    event_type: Optional[str] = None,
    drug_name: Optional[str] = None,
    manufacturer: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    bounds: Optional[str] = None,  # sw_lat,sw_lng,ne_lat,ne_lng
    data_source_id: Optional[int] = None,
    db: Session = Depends(get_db),
):
    """Get paginated list of drug events with filtering."""
    query = db.query(DrugEvent)

    # Exclude events from disabled data sources
    disabled_ids = db.query(DataSource.id).filter(DataSource.enabled == False)
    query = query.filter(
        (DrugEvent.data_source_id.is_(None)) | (~DrugEvent.data_source_id.in_(disabled_ids))
    )

    # Apply filters
    if entity_type:
        types = [t.strip() for t in entity_type.split(",")]
        query = query.filter(DrugEvent.entity_type.in_(types))

    if event_type:
        etypes = [t.strip() for t in event_type.split(",")]
        query = query.filter(DrugEvent.event_type.in_(etypes))

    if drug_name:
        names = [n.strip() for n in drug_name.split(",")]
        query = query.filter(DrugEvent.drug_name.in_(names))
    
    if manufacturer:
        manufacturers = [m.strip() for m in manufacturer.split(",")]
        query = query.filter(DrugEvent.manufacturer.in_(manufacturers))
    
    if date_from:
        query = query.filter(DrugEvent.event_date >= date_from)
    
    if date_to:
        query = query.filter(DrugEvent.event_date <= date_to)
    
    if bounds:
        try:
            sw_lat, sw_lng, ne_lat, ne_lng = map(float, bounds.split(","))
            query = query.filter(
                DrugEvent.latitude >= sw_lat,
                DrugEvent.latitude <= ne_lat,
                DrugEvent.longitude >= sw_lng,
                DrugEvent.longitude <= ne_lng,
            )
        except ValueError:
            pass  # Invalid bounds format, ignore
    
    if data_source_id:
        query = query.filter(DrugEvent.data_source_id == data_source_id)
    
    # Get total count
    total = query.count()
    
    # Paginate
    offset = (page - 1) * per_page
    events = query.order_by(DrugEvent.event_date.desc()).offset(offset).limit(per_page).all()
    
    return schemas.EventsResponse(
        events=events,
        total=total,
        page=page,
        per_page=per_page,
    )


@router.get("/bulk")
def bulk_events(
    entity_type: Optional[str] = None,
    event_type: Optional[str] = None,
    drug_name: Optional[str] = None,
    manufacturer: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    bounds: Optional[str] = None,
    include_disabled: bool = Query(False, description="Include events from disabled sources"),
    db: Session = Depends(get_db),
):
    """Return all matching events in a single response (no pagination).

    Used by the map layer and table view to avoid hundreds of paginated requests.
    Returns lightweight dicts instead of Pydantic models for speed.

    When include_disabled=true, returns events from ALL sources (enabled + disabled).
    Frontend can then filter by source enabled state client-side for instant toggling.
    """
    query = db.query(DrugEvent)

    # Optionally exclude disabled sources (default behavior for backwards compat)
    if not include_disabled:
        disabled_ids = db.query(DataSource.id).filter(DataSource.enabled == False)
        query = query.filter(
            (DrugEvent.data_source_id.is_(None)) | (~DrugEvent.data_source_id.in_(disabled_ids))
        )

    if entity_type:
        query = query.filter(DrugEvent.entity_type.in_([t.strip() for t in entity_type.split(",")]))
    if event_type:
        query = query.filter(DrugEvent.event_type.in_([t.strip() for t in event_type.split(",")]))
    if drug_name:
        query = query.filter(DrugEvent.drug_name.in_([n.strip() for n in drug_name.split(",")]))
    if manufacturer:
        query = query.filter(DrugEvent.manufacturer.in_([m.strip() for m in manufacturer.split(",")]))
    if date_from:
        query = query.filter(DrugEvent.event_date >= date_from)
    if date_to:
        query = query.filter(DrugEvent.event_date <= date_to)
    if bounds:
        try:
            sw_lat, sw_lng, ne_lat, ne_lng = map(float, bounds.split(","))
            query = query.filter(
                DrugEvent.latitude >= sw_lat, DrugEvent.latitude <= ne_lat,
                DrugEvent.longitude >= sw_lng, DrugEvent.longitude <= ne_lng,
            )
        except ValueError:
            pass

    events = query.order_by(DrugEvent.event_date.desc()).all()

    return {
        "events": [
            {
                "id": e.id,
                "ndc_code": e.ndc_code,
                "drug_name": e.drug_name,
                "manufacturer": e.manufacturer,
                "batch_lot": e.batch_lot,
                "event_type": e.event_type,
                "entity_name": e.entity_name,
                "entity_type": e.entity_type,
                "latitude": e.latitude,
                "longitude": e.longitude,
                "city": e.city,
                "state": e.state,
                "event_date": e.event_date,
                "quantity": e.quantity,
                "data_source_id": e.data_source_id,
            }
            for e in events
        ],
        "total": len(events),
    }


@router.get("/heatmap", response_model=List[schemas.HeatmapPoint])
def get_heatmap_data(
    entity_type: Optional[str] = None,
    event_type: Optional[str] = None,
    drug_name: Optional[str] = None,
    manufacturer: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    bounds: Optional[str] = None,
    db: Session = Depends(get_db),
):
    """Get aggregated heatmap data points."""
    query = db.query(
        DrugEvent.latitude,
        DrugEvent.longitude,
        func.sum(func.coalesce(DrugEvent.quantity, 1)).label("weight"),
    )

    # Exclude events from disabled data sources
    disabled_ids = db.query(DataSource.id).filter(DataSource.enabled == False)
    query = query.filter(
        (DrugEvent.data_source_id.is_(None)) | (~DrugEvent.data_source_id.in_(disabled_ids))
    )

    # Apply same filters as list_events
    if entity_type:
        types = [t.strip() for t in entity_type.split(",")]
        query = query.filter(DrugEvent.entity_type.in_(types))

    if event_type:
        etypes = [t.strip() for t in event_type.split(",")]
        query = query.filter(DrugEvent.event_type.in_(etypes))

    if drug_name:
        names = [n.strip() for n in drug_name.split(",")]
        query = query.filter(DrugEvent.drug_name.in_(names))
    
    if manufacturer:
        manufacturers = [m.strip() for m in manufacturer.split(",")]
        query = query.filter(DrugEvent.manufacturer.in_(manufacturers))
    
    if date_from:
        query = query.filter(DrugEvent.event_date >= date_from)
    
    if date_to:
        query = query.filter(DrugEvent.event_date <= date_to)
    
    if bounds:
        try:
            sw_lat, sw_lng, ne_lat, ne_lng = map(float, bounds.split(","))
            query = query.filter(
                DrugEvent.latitude >= sw_lat,
                DrugEvent.latitude <= ne_lat,
                DrugEvent.longitude >= sw_lng,
                DrugEvent.longitude <= ne_lng,
            )
        except ValueError:
            pass
    
    # Group by location (rounded to reduce points)
    results = query.group_by(
        func.round(DrugEvent.latitude, 2),
        func.round(DrugEvent.longitude, 2),
    ).all()
    
    return [
        schemas.HeatmapPoint(lat=r[0], lng=r[1], weight=float(r[2]))
        for r in results
    ]


@router.get("/stats", response_model=schemas.EventStats)
def get_event_stats(
    entity_type: Optional[str] = None,
    event_type: Optional[str] = None,
    drug_name: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
):
    """Get summary statistics for current filter."""
    query = db.query(DrugEvent)

    # Exclude events from disabled data sources
    disabled_ids = db.query(DataSource.id).filter(DataSource.enabled == False)
    query = query.filter(
        (DrugEvent.data_source_id.is_(None)) | (~DrugEvent.data_source_id.in_(disabled_ids))
    )

    if entity_type:
        types = [t.strip() for t in entity_type.split(",")]
        query = query.filter(DrugEvent.entity_type.in_(types))

    if event_type:
        etypes = [t.strip() for t in event_type.split(",")]
        query = query.filter(DrugEvent.event_type.in_(etypes))

    if drug_name:
        names = [n.strip() for n in drug_name.split(",")]
        query = query.filter(DrugEvent.drug_name.in_(names))
    
    if date_from:
        query = query.filter(DrugEvent.event_date >= date_from)
    
    if date_to:
        query = query.filter(DrugEvent.event_date <= date_to)
    
    total_events = query.count()

    # Build base filter for enabled sources (reuse for all sub-queries)
    enabled_filter = (DrugEvent.data_source_id.is_(None)) | (~DrugEvent.data_source_id.in_(disabled_ids))

    unique_drugs = db.query(func.count(func.distinct(DrugEvent.drug_name))).filter(enabled_filter).scalar() or 0
    unique_manufacturers = db.query(func.count(func.distinct(DrugEvent.manufacturer))).filter(enabled_filter).scalar() or 0
    unique_entities = db.query(func.count(func.distinct(DrugEvent.entity_name))).filter(enabled_filter).scalar() or 0

    # Count distinct entities per entity type (only from enabled sources)
    type_counts_rows = (
        db.query(DrugEvent.entity_type, func.count(func.distinct(DrugEvent.entity_name)))
        .filter(enabled_filter)
        .group_by(DrugEvent.entity_type)
        .all()
    )
    entity_type_counts = {row[0]: row[1] for row in type_counts_rows}

    # Count events per event type (only from enabled sources)
    event_type_counts_rows = (
        db.query(DrugEvent.event_type, func.count(DrugEvent.id))
        .filter(enabled_filter)
        .group_by(DrugEvent.event_type)
        .all()
    )
    event_type_counts = {row[0]: row[1] for row in event_type_counts_rows}

    return schemas.EventStats(
        total_events=total_events,
        unique_drugs=unique_drugs,
        unique_manufacturers=unique_manufacturers,
        unique_entities=unique_entities,
        entity_type_counts=entity_type_counts,
        event_type_counts=event_type_counts,
    )


@router.get("/date-range", response_model=schemas.DateRange)
def get_date_range(db: Session = Depends(get_db)):
    """Get the min and max dates in the dataset."""
    min_date = db.query(func.min(DrugEvent.event_date)).scalar()
    max_date = db.query(func.max(DrugEvent.event_date)).scalar()
    
    return schemas.DateRange(
        min_date=min_date or "",
        max_date=max_date or "",
    )


@router.get("/clusters")
def get_clusters(
    zoom: int = Query(..., ge=0, le=18),
    bounds: str = Query(...),  # sw_lat,sw_lng,ne_lat,ne_lng
    entity_type: Optional[str] = None,
    event_type: Optional[str] = None,
    drug_name: Optional[str] = None,
    manufacturer: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    db: Session = Depends(get_db),
):
    """Get clustered event data for map rendering.

    At low zoom levels, returns aggregated clusters.
    At high zoom levels (14+), returns individual points.

    Results are cached in Redis for 60 seconds to improve performance
    on repeated requests with the same parameters.

    Args:
        zoom: Current map zoom level (0-18)
        bounds: Viewport bounds as sw_lat,sw_lng,ne_lat,ne_lng
        Other args: Standard event filters

    Returns:
        {
            "clusters": [{"lat", "lng", "count", "manufacturer_count", ...}],
            "points": [{"id", "lat", "lng", "entity_type", ...}]
        }
    """
    import json

    # Check cache first
    redis_client = get_redis()
    key = cache_key(
        "clusters", zoom, bounds, entity_type, event_type,
        drug_name, manufacturer, date_from, date_to,
        prefix="clusters"
    )

    if redis_client:
        try:
            cached = redis_client.get(key)
            if cached:
                return json.loads(cached)
        except Exception:
            pass  # Cache miss or error, continue to compute

    # Parse bounds
    try:
        sw_lat, sw_lng, ne_lat, ne_lng = map(float, bounds.split(","))
    except ValueError:
        return {"clusters": [], "points": []}

    # Base query with filters
    query = db.query(DrugEvent)

    # Exclude disabled sources
    disabled_ids = db.query(DataSource.id).filter(DataSource.enabled == False)
    query = query.filter(
        (DrugEvent.data_source_id.is_(None)) | (~DrugEvent.data_source_id.in_(disabled_ids))
    )

    # Bounds filter
    query = query.filter(
        DrugEvent.latitude >= sw_lat,
        DrugEvent.latitude <= ne_lat,
        DrugEvent.longitude >= sw_lng,
        DrugEvent.longitude <= ne_lng,
    )

    # Apply optional filters
    if entity_type:
        query = query.filter(DrugEvent.entity_type.in_([t.strip() for t in entity_type.split(",")]))
    if event_type:
        query = query.filter(DrugEvent.event_type.in_([t.strip() for t in event_type.split(",")]))
    if drug_name:
        query = query.filter(DrugEvent.drug_name.in_([n.strip() for n in drug_name.split(",")]))
    if manufacturer:
        query = query.filter(DrugEvent.manufacturer.in_([m.strip() for m in manufacturer.split(",")]))
    if date_from:
        query = query.filter(DrugEvent.event_date >= date_from)
    if date_to:
        query = query.filter(DrugEvent.event_date <= date_to)

    # At high zoom, return individual points
    if zoom >= POINT_ZOOM_THRESHOLD:
        events = query.limit(10000).all()  # Cap at 10k points for performance
        result = {
            "clusters": [],
            "points": [
                {
                    "id": e.id,
                    "lat": e.latitude,
                    "lng": e.longitude,
                    "entity_type": e.entity_type,
                    "event_date": e.event_date,
                    "qty": e.quantity or 0,
                    "drug_name": e.drug_name,
                }
                for e in events
            ],
        }
        # Cache result for 60 seconds
        if redis_client:
            try:
                redis_client.setex(key, 60, json.dumps(result, default=str))
            except Exception:
                pass
        return result

    # Cluster events using SQL aggregation for performance
    # Use rounding to create grid cells based on zoom level
    # Higher zoom = more precision = smaller cells
    precision_map = {0: 1, 1: 1, 2: 2, 3: 4, 4: 8, 5: 16, 6: 32, 7: 64, 8: 128, 9: 256, 10: 512, 11: 1024, 12: 2048, 13: 4096}
    precision = precision_map.get(zoom, 8)  # Points per degree

    # Build SQL aggregation query - cluster by rounded lat/lng
    from sqlalchemy import func, case, literal_column

    # Round lat/lng to create grid cells
    lat_cell = (func.round(DrugEvent.latitude * precision) / precision).label('lat_cell')
    lng_cell = (func.round(DrugEvent.longitude * precision) / precision).label('lng_cell')

    # Build the aggregation query
    cluster_query = db.query(
        func.avg(DrugEvent.latitude).label('lat'),
        func.avg(DrugEvent.longitude).label('lng'),
        func.count().label('count'),
        func.sum(case((DrugEvent.entity_type == 'manufacturer', 1), else_=0)).label('manufacturer_count'),
        func.sum(case((DrugEvent.entity_type == 'distributor', 1), else_=0)).label('distributor_count'),
        func.sum(case((DrugEvent.entity_type == 'pharmacy', 1), else_=0)).label('pharmacy_count'),
        func.sum(case((DrugEvent.entity_type == 'hospital', 1), else_=0)).label('hospital_count'),
        lat_cell,
        lng_cell,
    )

    # Exclude disabled sources
    cluster_query = cluster_query.filter(
        (DrugEvent.data_source_id.is_(None)) | (~DrugEvent.data_source_id.in_(disabled_ids))
    )

    # Bounds filter
    cluster_query = cluster_query.filter(
        DrugEvent.latitude >= sw_lat,
        DrugEvent.latitude <= ne_lat,
        DrugEvent.longitude >= sw_lng,
        DrugEvent.longitude <= ne_lng,
    )

    # Apply optional filters
    if entity_type:
        cluster_query = cluster_query.filter(DrugEvent.entity_type.in_([t.strip() for t in entity_type.split(",")]))
    if event_type:
        cluster_query = cluster_query.filter(DrugEvent.event_type.in_([t.strip() for t in event_type.split(",")]))
    if drug_name:
        cluster_query = cluster_query.filter(DrugEvent.drug_name.in_([n.strip() for n in drug_name.split(",")]))
    if manufacturer:
        cluster_query = cluster_query.filter(DrugEvent.manufacturer.in_([m.strip() for m in manufacturer.split(",")]))
    if date_from:
        cluster_query = cluster_query.filter(DrugEvent.event_date >= date_from)
    if date_to:
        cluster_query = cluster_query.filter(DrugEvent.event_date <= date_to)

    # Group by grid cell
    cluster_query = cluster_query.group_by(lat_cell, lng_cell)

    # Execute and build result
    clusters = []
    for row in cluster_query.all():
        clusters.append({
            "lat": row.lat,
            "lng": row.lng,
            "count": row.count,
            "manufacturer_count": row.manufacturer_count or 0,
            "distributor_count": row.distributor_count or 0,
            "pharmacy_count": row.pharmacy_count or 0,
            "hospital_count": row.hospital_count or 0,
        })

    result = {"clusters": clusters, "points": []}

    # Cache result for 60 seconds
    if redis_client:
        try:
            redis_client.setex(key, 60, json.dumps(result, default=str))
        except Exception:
            pass

    return result


@router.get("/clusters/timelapse")
def get_timelapse_clusters(
    zoom: int = Query(..., ge=0, le=18),
    bounds: str = Query(...),  # sw_lat,sw_lng,ne_lat,ne_lng
    step_size: str = Query("week"),  # day, week, month
    entity_type: Optional[str] = None,
    event_type: Optional[str] = None,
    drug_name: Optional[str] = None,
    manufacturer: Optional[str] = None,
    db: Session = Depends(get_db),
):
    """Pre-compute cluster snapshots for timelapse playback.

    Returns all snapshots in one response to avoid per-frame network requests.
    Each snapshot shows cumulative events up to that date.

    Args:
        zoom: Map zoom level for clustering precision
        bounds: Viewport bounds as sw_lat,sw_lng,ne_lat,ne_lng
        step_size: Time step between snapshots (day, week, month)
        Other args: Standard event filters

    Returns:
        {
            "snapshots": {
                "2024-01-01": {"clusters": [...], "total": 100},
                "2024-01-08": {"clusters": [...], "total": 250},
                ...
            },
            "dates": ["2024-01-01", "2024-01-08", ...],
            "total_snapshots": 52
        }
    """
    from datetime import datetime, timedelta

    # Parse bounds
    try:
        sw_lat, sw_lng, ne_lat, ne_lng = map(float, bounds.split(","))
    except ValueError:
        return {"snapshots": {}, "dates": [], "total_snapshots": 0}

    # Get date range
    min_date_str = db.query(func.min(DrugEvent.event_date)).scalar()
    max_date_str = db.query(func.max(DrugEvent.event_date)).scalar()

    if not min_date_str or not max_date_str:
        return {"snapshots": {}, "dates": [], "total_snapshots": 0}

    min_date = datetime.fromisoformat(min_date_str)
    max_date = datetime.fromisoformat(max_date_str)

    # Calculate step delta
    step_days = {"day": 1, "week": 7, "month": 30}.get(step_size, 7)
    step_delta = timedelta(days=step_days)

    # Generate snapshot dates
    dates = []
    current = min_date
    while current <= max_date:
        dates.append(current.strftime("%Y-%m-%d"))
        current += step_delta
    # Always include max date as final snapshot
    if dates[-1] != max_date.strftime("%Y-%m-%d"):
        dates.append(max_date.strftime("%Y-%m-%d"))

    # Limit to reasonable number of snapshots (max 200)
    if len(dates) > 200:
        # Sample evenly
        step = len(dates) // 200
        dates = dates[::step]
        if dates[-1] != max_date.strftime("%Y-%m-%d"):
            dates.append(max_date.strftime("%Y-%m-%d"))

    # Base query with filters (no date filter yet)
    base_query = db.query(DrugEvent)

    # Exclude disabled sources
    disabled_ids = db.query(DataSource.id).filter(DataSource.enabled == False)
    base_query = base_query.filter(
        (DrugEvent.data_source_id.is_(None)) | (~DrugEvent.data_source_id.in_(disabled_ids))
    )

    # Bounds filter
    base_query = base_query.filter(
        DrugEvent.latitude >= sw_lat,
        DrugEvent.latitude <= ne_lat,
        DrugEvent.longitude >= sw_lng,
        DrugEvent.longitude <= ne_lng,
    )

    # Apply optional filters
    if entity_type:
        base_query = base_query.filter(DrugEvent.entity_type.in_([t.strip() for t in entity_type.split(",")]))
    if event_type:
        base_query = base_query.filter(DrugEvent.event_type.in_([t.strip() for t in event_type.split(",")]))
    if drug_name:
        base_query = base_query.filter(DrugEvent.drug_name.in_([n.strip() for n in drug_name.split(",")]))
    if manufacturer:
        base_query = base_query.filter(DrugEvent.manufacturer.in_([m.strip() for m in manufacturer.split(",")]))

    # Fetch all events once (more efficient than per-snapshot queries)
    all_events = base_query.order_by(DrugEvent.event_date).all()

    # Pre-sort events by date for efficient snapshot building
    precision = ZOOM_TO_PRECISION.get(zoom, 5)

    # Build snapshots by accumulating events
    snapshots = {}
    event_idx = 0
    accumulated = {}  # geohash -> cluster data

    for date_str in dates:
        # Add events up to this date
        while event_idx < len(all_events) and all_events[event_idx].event_date <= date_str:
            e = all_events[event_idx]
            gh = pgh.encode(e.latitude, e.longitude, precision=precision)

            if gh not in accumulated:
                accumulated[gh] = {
                    "lat_sum": 0,
                    "lng_sum": 0,
                    "count": 0,
                    "manufacturer_count": 0,
                    "distributor_count": 0,
                    "pharmacy_count": 0,
                    "hospital_count": 0,
                }

            c = accumulated[gh]
            c["lat_sum"] += e.latitude
            c["lng_sum"] += e.longitude
            c["count"] += 1

            if e.entity_type == "manufacturer":
                c["manufacturer_count"] += 1
            elif e.entity_type == "distributor":
                c["distributor_count"] += 1
            elif e.entity_type == "pharmacy":
                c["pharmacy_count"] += 1
            elif e.entity_type == "hospital":
                c["hospital_count"] += 1

            event_idx += 1

        # Build cluster list for this snapshot
        total = sum(c["count"] for c in accumulated.values())
        clusters = [
            {
                "lat": c["lat_sum"] / c["count"],
                "lng": c["lng_sum"] / c["count"],
                "count": c["count"],
                "manufacturer_count": c["manufacturer_count"],
                "distributor_count": c["distributor_count"],
                "pharmacy_count": c["pharmacy_count"],
                "hospital_count": c["hospital_count"],
            }
            for c in accumulated.values()
        ]

        snapshots[date_str] = {
            "clusters": clusters,
            "total": total,
        }

    return {
        "snapshots": snapshots,
        "dates": dates,
        "total_snapshots": len(dates),
    }


@router.get("/{event_id}", response_model=schemas.DrugEvent)
def get_event(event_id: int, db: Session = Depends(get_db)):
    """Get a single drug event by ID."""
    event = db.query(DrugEvent).filter(DrugEvent.id == event_id).first()
    if not event:
        from fastapi import HTTPException
        raise HTTPException(status_code=404, detail="Event not found")
    return event
