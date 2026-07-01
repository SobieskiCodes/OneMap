"""Serve vector tiles from .mbtiles files."""
import os
import sqlite3
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

router = APIRouter(prefix="/api/tiles", tags=["tiles"])

# Base directory for tile storage (configurable via env var)
# Use absolute path relative to this file's location
_APP_DIR = Path(__file__).parent.parent.parent  # backend/
TILES_DIR = Path(os.getenv("TILES_DIR", str(_APP_DIR / "tiles")))


def get_mbtiles_path(data_source_id: int, timelapse_date: Optional[str] = None) -> Path:
    """Get path to .mbtiles file for a data source."""
    ds_dir = TILES_DIR / str(data_source_id)

    if timelapse_date:
        return ds_dir / "timelapse" / f"{timelapse_date}.mbtiles"
    else:
        return ds_dir / "events.mbtiles"


def get_tile(mbtiles_path: Path, z: int, x: int, y: int) -> Optional[bytes]:
    """Fetch a single tile from an .mbtiles file.

    Args:
        mbtiles_path: Path to .mbtiles file
        z: Zoom level
        x: Tile column
        y: Tile row (XYZ scheme, will be converted to TMS)

    Returns:
        Tile data as bytes, or None if not found
    """
    if not mbtiles_path.exists():
        return None

    # MBTiles uses TMS y-coordinate (flipped from XYZ)
    tms_y = (1 << z) - 1 - y

    try:
        conn = sqlite3.connect(mbtiles_path)
        cursor = conn.cursor()
        cursor.execute(
            "SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?",
            (z, x, tms_y)
        )
        row = cursor.fetchone()
        conn.close()

        return row[0] if row else None
    except sqlite3.Error:
        return None


# Static routes MUST come before parameterized routes
@router.get("/all/status")
def get_all_tile_status():
    """Get tile status for all data sources."""
    from ..database import SessionLocal
    from ..models import DataSource

    db = SessionLocal()
    try:
        sources = db.query(DataSource).all()
        results = []

        for source in sources:
            mbtiles_path = get_mbtiles_path(source.id)
            tiles_exist = mbtiles_path.exists()

            result = {
                "data_source_id": source.id,
                "name": source.name,
                "enabled": source.enabled,
                "status": source.status,
                "event_count": 0,
                "tiles_exist": tiles_exist,
                "tile_size_mb": None,
                "status_match": False,
            }

            from sqlalchemy import func
            from ..models import DrugEvent
            result["event_count"] = db.query(func.count(DrugEvent.id)).filter(
                DrugEvent.data_source_id == source.id
            ).scalar() or 0

            if tiles_exist:
                stat = mbtiles_path.stat()
                result["tile_size_mb"] = round(stat.st_size / (1024 * 1024), 2)

            result["status_match"] = (
                (source.status == 'ready' and tiles_exist) or
                (source.status in ['pending', 'generating'] and not tiles_exist) or
                (source.status == 'error')
            )

            results.append(result)

        return {"sources": results}
    finally:
        db.close()


@router.get("/{data_source_id}/{z}/{x}/{y}.pbf")
def serve_tile(data_source_id: int, z: int, x: int, y: int):
    """Serve a vector tile for a data source.

    Args:
        data_source_id: ID of the data source
        z: Zoom level (0-14)
        x: Tile column
        y: Tile row
    """
    mbtiles_path = get_mbtiles_path(data_source_id)

    if not mbtiles_path.exists():
        raise HTTPException(
            status_code=404,
            detail=f"Tiles not found for data source {data_source_id}. Run tile generation first."
        )

    tile_data = get_tile(mbtiles_path, z, x, y)

    if tile_data is None:
        # Return empty tile (not an error - tile may just be empty at this location)
        raise HTTPException(status_code=204, detail="Empty tile")

    return Response(
        content=tile_data,
        media_type="application/x-protobuf",
        headers={
            "Content-Encoding": "gzip",  # tippecanoe gzips tiles by default
            "Cache-Control": "public, max-age=86400",  # Cache 24 hours
            "Access-Control-Allow-Origin": "*",
        }
    )


@router.get("/{data_source_id}/timelapse/{date}/{z}/{x}/{y}.pbf")
def serve_timelapse_tile(data_source_id: int, date: str, z: int, x: int, y: int):
    """Serve a timelapse snapshot tile.

    Args:
        data_source_id: ID of the data source
        date: Snapshot date (YYYY-MM-DD)
        z: Zoom level
        x: Tile column
        y: Tile row
    """
    mbtiles_path = get_mbtiles_path(data_source_id, timelapse_date=date)

    if not mbtiles_path.exists():
        raise HTTPException(
            status_code=404,
            detail=f"Timelapse snapshot {date} not found for data source {data_source_id}"
        )

    tile_data = get_tile(mbtiles_path, z, x, y)

    if tile_data is None:
        raise HTTPException(status_code=204, detail="Empty tile")

    return Response(
        content=tile_data,
        media_type="application/x-protobuf",
        headers={
            "Content-Encoding": "gzip",
            "Cache-Control": "public, max-age=86400",
            "Access-Control-Allow-Origin": "*",
        }
    )


@router.get("/{data_source_id}/metadata")
def get_tile_metadata(data_source_id: int):
    """Get metadata for a data source's tiles.

    Returns bounds, zoom levels, and available timelapse dates.
    """
    mbtiles_path = get_mbtiles_path(data_source_id)

    if not mbtiles_path.exists():
        raise HTTPException(
            status_code=404,
            detail=f"Tiles not found for data source {data_source_id}"
        )

    # Read metadata from .mbtiles
    try:
        conn = sqlite3.connect(mbtiles_path)
        cursor = conn.cursor()
        cursor.execute("SELECT name, value FROM metadata")
        metadata = dict(cursor.fetchall())
        conn.close()
    except sqlite3.Error as e:
        raise HTTPException(status_code=500, detail=f"Error reading tiles: {e}")

    # Check for timelapse snapshots
    timelapse_dir = TILES_DIR / str(data_source_id) / "timelapse"
    timelapse_dates = []
    if timelapse_dir.exists():
        timelapse_dates = sorted([
            f.stem for f in timelapse_dir.glob("*.mbtiles")
        ])

    return {
        "data_source_id": data_source_id,
        "tiles_ready": True,
        "metadata": metadata,
        "timelapse_dates": timelapse_dates,
        "timelapse_count": len(timelapse_dates),
    }


@router.get("/{data_source_id}/status")
def get_tile_status(data_source_id: int):
    """Check if tiles exist for a data source with file details."""
    mbtiles_path = get_mbtiles_path(data_source_id)
    timelapse_dir = TILES_DIR / str(data_source_id) / "timelapse"

    result = {
        "data_source_id": data_source_id,
        "tiles_ready": mbtiles_path.exists(),
        "timelapse_ready": timelapse_dir.exists() and any(timelapse_dir.glob("*.mbtiles")),
        "tile_file": None,
        "tile_size_mb": None,
        "tile_modified": None,
    }

    if mbtiles_path.exists():
        stat = mbtiles_path.stat()
        result["tile_file"] = str(mbtiles_path)
        result["tile_size_mb"] = round(stat.st_size / (1024 * 1024), 2)
        result["tile_modified"] = stat.st_mtime

    return result


@router.post("/{data_source_id}/generate")
def generate_tiles_endpoint(
    data_source_id: int,
    timelapse: bool = Query(True, description="Generate timelapse snapshots"),
):
    """Trigger tile generation for a data source.

    This runs tippecanoe via Docker to generate vector tiles from the
    data source's events. Can take several minutes for large datasets.

    Args:
        data_source_id: ID of the data source to generate tiles for
        timelapse: Whether to also generate timelapse snapshots
    """
    from ..tasks import start_tile_generation_with_timelapse, get_task_status

    # Check if already running
    if get_task_status(data_source_id) == "running":
        return {
            "status": "already_running",
            "data_source_id": data_source_id,
            "message": "Tile generation is already in progress",
        }

    # Start tile generation in background thread
    started = start_tile_generation_with_timelapse(data_source_id, include_timelapse=timelapse)

    if started:
        return {
            "status": "started",
            "data_source_id": data_source_id,
            "message": f"Tile generation started{' with timelapse' if timelapse else ''}",
        }
    else:
        return {
            "status": "already_running",
            "data_source_id": data_source_id,
            "message": "Tile generation is already in progress",
        }
