"""Background task management for async operations like tile generation."""
import asyncio
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Optional

from sqlalchemy.orm import Session

from .database import SessionLocal, engine
from .models import DataSource, DrugEvent, TileSet


# Track running tasks by data_source_id
_running_tasks: dict[int, threading.Thread] = {}

# Number of parallel workers for timelapse generation
TIMELAPSE_WORKERS = 4


# =============================================================================
# MBTILES METADATA - Tiles are self-describing via embedded metadata
# =============================================================================

def write_mbtiles_metadata(mbtiles_path: str, metadata: dict):
    """Write custom metadata into an mbtiles file.

    MBTiles is a SQLite database with a `metadata` table (name, value pairs).
    We add our custom fields to track data source association.
    """
    conn = sqlite3.connect(mbtiles_path)
    try:
        cursor = conn.cursor()
        for key, value in metadata.items():
            # Use INSERT OR REPLACE to handle existing keys
            cursor.execute(
                "INSERT OR REPLACE INTO metadata (name, value) VALUES (?, ?)",
                (key, str(value))
            )
        conn.commit()
    finally:
        conn.close()


def read_mbtiles_metadata(mbtiles_path: str) -> dict:
    """Read all metadata from an mbtiles file."""
    if not os.path.exists(mbtiles_path):
        return {}

    conn = sqlite3.connect(mbtiles_path)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT name, value FROM metadata")
        return {row[0]: row[1] for row in cursor.fetchall()}
    except sqlite3.Error:
        return {}
    finally:
        conn.close()


def discover_tiles_on_disk(tiles_dir: str = None) -> list[dict]:
    """Scan tiles directory and discover all mbtiles files with their metadata.

    Returns list of dicts with: file_path, data_source_id, data_source_name,
    event_count, created_at, file_size_bytes
    """
    if tiles_dir is None:
        backend_dir = Path(__file__).parent.parent
        tiles_dir = backend_dir / "tiles"
    else:
        tiles_dir = Path(tiles_dir)

    if not tiles_dir.exists():
        return []

    discovered = []
    for mbtiles_file in tiles_dir.rglob("*.mbtiles"):
        metadata = read_mbtiles_metadata(str(mbtiles_file))

        # Try to get data_source_id from metadata, fall back to directory name
        data_source_id = metadata.get("data_source_id")
        if data_source_id is None:
            # Legacy: try to parse from directory structure (tiles/{id}/events.mbtiles)
            try:
                data_source_id = int(mbtiles_file.parent.name)
            except ValueError:
                continue  # Skip files we can't associate
        else:
            data_source_id = int(data_source_id)

        discovered.append({
            "file_path": str(mbtiles_file),
            "data_source_id": data_source_id,
            "data_source_name": metadata.get("data_source_name", "Unknown"),
            "event_count": int(metadata.get("event_count", 0)),
            "created_at": metadata.get("created_at"),
            "file_size_bytes": mbtiles_file.stat().st_size,
        })

    return discovered


def sync_tiles_with_database():
    """Sync tiles on disk with the tile_sets table.

    - Tiles on disk but not in DB: register them
    - Tiles in DB but not on disk: remove stale records
    - Tiles on disk for non-existent data sources: delete orphaned tiles
    """
    db = SessionLocal()
    try:
        # Get all data source IDs
        valid_source_ids = {s.id for s in db.query(DataSource.id).all()}

        # Get tiles currently in DB
        db_tiles = {t.data_source_id: t for t in db.query(TileSet).all()}

        # Discover tiles on disk
        disk_tiles = discover_tiles_on_disk()
        disk_tile_ids = {t["data_source_id"] for t in disk_tiles}

        # Register tiles on disk but not in DB (if source exists)
        for tile_info in disk_tiles:
            source_id = tile_info["data_source_id"]

            if source_id not in valid_source_ids:
                # Orphaned tile - source doesn't exist, delete the file
                file_path = Path(tile_info["file_path"])
                if file_path.exists():
                    file_path.unlink()
                    # Remove parent dir if empty
                    if file_path.parent.exists() and not any(file_path.parent.iterdir()):
                        file_path.parent.rmdir()
                continue

            if source_id not in db_tiles:
                # Tile on disk but not in DB - register it
                tile_set = TileSet(
                    data_source_id=source_id,
                    file_path=tile_info["file_path"],
                    event_count=tile_info["event_count"],
                    file_size_bytes=tile_info["file_size_bytes"],
                    min_zoom=0,
                    max_zoom=14,
                )
                db.add(tile_set)

        # Remove DB records for tiles that don't exist on disk
        for source_id, tile_set in db_tiles.items():
            if source_id not in disk_tile_ids:
                db.delete(tile_set)

        db.commit()
    finally:
        db.close()


def get_task_status(data_source_id: int) -> Optional[str]:
    """Check if a tile generation task is running for a data source."""
    thread = _running_tasks.get(data_source_id)
    if thread and thread.is_alive():
        return "running"
    return None


def update_source_status(data_source_id: int, status: str, message: Optional[str] = None):
    """Update data source status in the database."""
    db = SessionLocal()
    try:
        source = db.query(DataSource).filter(DataSource.id == data_source_id).first()
        if source:
            source.status = status
            source.status_message = message
            db.commit()
    finally:
        db.close()


def register_tile_set(data_source_id: int, file_path: str, event_count: int):
    """Register a tile set in the database (create or update)."""
    db = SessionLocal()
    try:
        # Get file size
        file_size = None
        if os.path.exists(file_path):
            file_size = os.path.getsize(file_path)

        # Check for existing tile set
        existing = db.query(TileSet).filter(TileSet.data_source_id == data_source_id).first()

        if existing:
            # Update existing
            existing.file_path = file_path
            existing.event_count = event_count
            existing.file_size_bytes = file_size
            existing.updated_at = datetime.now(timezone.utc)
        else:
            # Create new
            tile_set = TileSet(
                data_source_id=data_source_id,
                file_path=file_path,
                event_count=event_count,
                file_size_bytes=file_size,
                min_zoom=0,
                max_zoom=14,
            )
            db.add(tile_set)

        db.commit()
    finally:
        db.close()


def delete_tile_set(data_source_id: int) -> bool:
    """Delete tile set record and files for a data source.

    Returns:
        True if tiles were deleted, False if no tiles existed
    """
    import shutil
    from pathlib import Path

    db = SessionLocal()
    try:
        tile_set = db.query(TileSet).filter(TileSet.data_source_id == data_source_id).first()

        if not tile_set:
            # No tile set record, but check filesystem anyway (legacy cleanup)
            backend_dir = Path(__file__).parent.parent
            tiles_dir = backend_dir / "tiles" / str(data_source_id)
            if tiles_dir.exists():
                shutil.rmtree(tiles_dir)
                return True
            return False

        # Delete the tile file and directory
        file_path = Path(tile_set.file_path)
        if file_path.exists():
            file_path.unlink()

        # Delete parent directory if empty (the source_id directory)
        tiles_dir = file_path.parent
        if tiles_dir.exists() and not any(tiles_dir.iterdir()):
            tiles_dir.rmdir()

        # Delete the database record
        db.delete(tile_set)
        db.commit()
        return True
    finally:
        db.close()


def export_geojson_for_source(data_source_id: int, output_path: str) -> int:
    """Export events for a specific data source to GeoJSON.

    Args:
        data_source_id: ID of the data source to export
        output_path: Path for output GeoJSON file

    Returns:
        Number of events exported
    """
    db = SessionLocal()
    try:
        events = db.query(DrugEvent).filter(
            DrugEvent.data_source_id == data_source_id
        ).all()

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

        return len(features)
    finally:
        db.close()


def run_tippecanoe(geojson_path: str, output_path: str, use_docker: bool | None = None) -> tuple[bool, str]:
    """Run tippecanoe to generate .mbtiles from GeoJSON.

    Args:
        use_docker: If None (default), auto-detect based on OS:
                    - Windows: use Docker (tippecanoe doesn't run natively)
                    - Linux: use native tippecanoe (baked into K8s image)
                    Can be overridden via TIPPECANOE_USE_DOCKER env var.

    Returns:
        Tuple of (success, message)
    """
    # Auto-detect: Windows needs Docker, Linux uses native tippecanoe
    if use_docker is None:
        env_override = os.getenv("TIPPECANOE_USE_DOCKER")
        if env_override is not None:
            use_docker = env_override.lower() == "true"
        else:
            use_docker = sys.platform == "win32"

    # Ensure output directory exists
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)

    if use_docker:
        work_dir = Path(geojson_path).parent.absolute()
        geojson_name = Path(geojson_path).name
        output_dir = Path(output_path).parent.absolute()
        output_name = Path(output_path).name

        cmd = [
            "docker", "run", "--rm",
            "-v", f"{work_dir}:/input",
            "-v", f"{output_dir}:/output",
            "tippecanoe:local",
            "tippecanoe",
            "-o", f"/output/{output_name}",
            "-z", "14",
            "-Z", "0",
            "-r1",
            "--cluster-distance=60",
            "--cluster-maxzoom=12",
            "--accumulate-attribute=quantity:sum",
            "--force",
            "--no-tile-size-limit",
            "--layer=events",
            f"/input/{geojson_name}"
        ]
    else:
        cmd = [
            "tippecanoe",
            "-o", output_path,
            "-z", "14",
            "-Z", "0",
            "-r1",
            "--cluster-distance=60",
            "--cluster-maxzoom=12",
            "--accumulate-attribute=quantity:sum",
            "--force",
            "--no-tile-size-limit",
            "--layer=events",
            geojson_path
        ]

    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
        if result.returncode != 0:
            return False, f"tippecanoe failed: {result.stderr}"
        return True, "Tiles generated successfully"
    except subprocess.TimeoutExpired:
        return False, "Tile generation timed out (10 minutes)"
    except FileNotFoundError:
        if use_docker:
            return False, "Docker not found. Please start Docker Desktop to generate tiles."
        else:
            return False, "tippecanoe not found. Ensure it's installed and in PATH."
    except Exception as e:
        return False, str(e)


def generate_tiles_for_source(data_source_id: int, tiles_dir: str = "tiles"):
    """Generate tiles for a data source (runs in background thread).

    This function:
    1. Updates status to 'generating'
    2. Exports events to GeoJSON
    3. Runs tippecanoe to create .mbtiles
    4. Updates status to 'ready' or 'error'
    """
    import tempfile

    try:
        update_source_status(data_source_id, 'generating', 'Exporting events...')

        # Create temp file for GeoJSON
        with tempfile.NamedTemporaryFile(mode='w', suffix='.geojson', delete=False) as tmp:
            tmp_path = tmp.name

        try:
            # Export events to GeoJSON
            event_count = export_geojson_for_source(data_source_id, tmp_path)

            if event_count == 0:
                update_source_status(data_source_id, 'ready', 'No events to tile')
                return

            update_source_status(data_source_id, 'generating', f'Running tippecanoe on {event_count:,} events...')

            # Determine output path
            backend_dir = Path(__file__).parent.parent
            output_path = backend_dir / tiles_dir / str(data_source_id) / "events.mbtiles"

            # Run tippecanoe (auto-detects Docker on Windows, native on Linux/K8s)
            success, message = run_tippecanoe(tmp_path, str(output_path))

            if success:
                # Get source name for metadata
                db = SessionLocal()
                try:
                    source = db.query(DataSource).filter(DataSource.id == data_source_id).first()
                    source_name = source.name if source else "Unknown"
                finally:
                    db.close()

                # Write metadata INTO the mbtiles file (self-describing tiles)
                write_mbtiles_metadata(str(output_path), {
                    "data_source_id": data_source_id,
                    "data_source_name": source_name,
                    "event_count": event_count,
                    "created_at": datetime.now(timezone.utc).isoformat(),
                    "generator": "onemap-tippecanoe",
                })

                # Register tiles in database
                register_tile_set(data_source_id, str(output_path), event_count)
                update_source_status(data_source_id, 'ready', f'Tiles generated for {event_count:,} events')
            else:
                update_source_status(data_source_id, 'error', message)

        finally:
            # Clean up temp file
            Path(tmp_path).unlink(missing_ok=True)

    except Exception as e:
        update_source_status(data_source_id, 'error', str(e))
    finally:
        # Remove from running tasks
        _running_tasks.pop(data_source_id, None)


def start_tile_generation(data_source_id: int) -> bool:
    """Start tile generation for a data source in the background.

    Returns:
        True if started, False if already running
    """
    # Check if already running
    existing = _running_tasks.get(data_source_id)
    if existing and existing.is_alive():
        return False

    # Start background thread
    thread = threading.Thread(
        target=generate_tiles_for_source,
        args=(data_source_id,),
        daemon=True
    )
    _running_tasks[data_source_id] = thread
    thread.start()

    return True


def generate_tiles_with_timelapse(data_source_id: int, tiles_dir: str = "tiles"):
    """Generate tiles for a data source with timelapse snapshots.

    This generates:
    1. Main tileset (events.mbtiles) - all events
    2. Timelapse snapshots - one mbtiles per date with cumulative events (PARALLEL)

    The timelapse uses adaptive granularity:
    - Last month: daily snapshots
    - Last year: weekly snapshots
    - Older: monthly snapshots
    """
    from datetime import timedelta

    try:
        update_source_status(data_source_id, 'generating', 'Exporting events for timelapse...')

        # Get date range for timelapse
        db = SessionLocal()
        try:
            from sqlalchemy import func
            min_date_str = db.query(func.min(DrugEvent.event_date)).filter(
                DrugEvent.data_source_id == data_source_id
            ).scalar()
            max_date_str = db.query(func.max(DrugEvent.event_date)).filter(
                DrugEvent.data_source_id == data_source_id
            ).scalar()
            source = db.query(DataSource).filter(DataSource.id == data_source_id).first()
            source_name = source.name if source else "Unknown"
        finally:
            db.close()

        if not min_date_str or not max_date_str:
            # No events, just generate empty main tiles
            generate_tiles_for_source(data_source_id, tiles_dir)
            return

        min_date = datetime.fromisoformat(min_date_str[:10])
        max_date = datetime.fromisoformat(max_date_str[:10])

        # Generate timelapse snapshot dates with adaptive granularity
        snapshots = []
        current = min_date
        while current <= max_date:
            days_from_max = (max_date - current).days
            if days_from_max <= 30:
                step = timedelta(days=1)  # Daily for last month
            elif days_from_max <= 365:
                step = timedelta(days=7)  # Weekly for last year
            else:
                step = timedelta(days=30)  # Monthly for older

            snapshots.append(current)
            current += step

        # Always include max date
        if snapshots[-1] < max_date:
            snapshots.append(max_date)

        # Limit snapshots to reasonable number (max 100)
        if len(snapshots) > 100:
            step = len(snapshots) // 100
            snapshots = snapshots[::step]
            if snapshots[-1] < max_date:
                snapshots.append(max_date)

        # Setup output paths
        backend_dir = Path(__file__).parent.parent
        ds_dir = backend_dir / tiles_dir / str(data_source_id)
        main_tiles = ds_dir / "events.mbtiles"
        timelapse_dir = ds_dir / "timelapse"
        timelapse_dir.mkdir(parents=True, exist_ok=True)

        # Step 1: Generate main tileset (all data)
        update_source_status(
            data_source_id, 'generating',
            'Generating main tiles...'
        )

        with tempfile.NamedTemporaryFile(mode='w', suffix='.geojson', delete=False) as tmp:
            tmp_path = tmp.name

        try:
            event_count = export_geojson_for_source(data_source_id, tmp_path)

            if event_count > 0:
                success, message = run_tippecanoe(tmp_path, str(main_tiles))
                if success:
                    # Write metadata
                    write_mbtiles_metadata(str(main_tiles), {
                        "data_source_id": data_source_id,
                        "data_source_name": source_name,
                        "event_count": event_count,
                        "created_at": datetime.now(timezone.utc).isoformat(),
                        "generator": "onemap-tippecanoe",
                    })
                    register_tile_set(data_source_id, str(main_tiles), event_count)
                else:
                    update_source_status(data_source_id, 'error', f'Main tiles failed: {message}')
                    return

            # Step 2: Generate timelapse snapshots IN PARALLEL
            total_snapshots = len(snapshots)
            completed_count = 0
            completed_lock = threading.Lock()
            failed_snapshots = []

            update_source_status(
                data_source_id, 'generating',
                f'Generating timelapse: 0/{total_snapshots} (parallel, {TIMELAPSE_WORKERS} workers)'
            )

            def on_snapshot_complete(date_str: str, success: bool, message: str):
                """Callback when a snapshot completes (thread-safe)."""
                nonlocal completed_count
                with completed_lock:
                    completed_count += 1
                    if not success:
                        failed_snapshots.append((date_str, message))
                    # Update progress
                    update_source_status(
                        data_source_id, 'generating',
                        f'Generating timelapse: {completed_count}/{total_snapshots}'
                    )

            # Run snapshots in parallel with ThreadPoolExecutor
            with ThreadPoolExecutor(max_workers=TIMELAPSE_WORKERS) as executor:
                futures = {
                    executor.submit(
                        generate_single_timelapse_snapshot,
                        data_source_id,
                        snapshot_date,
                        timelapse_dir
                    ): snapshot_date
                    for snapshot_date in snapshots
                }

                for future in as_completed(futures):
                    date_str, success, message = future.result()
                    on_snapshot_complete(date_str, success, message)

            # Final status
            if failed_snapshots:
                failed_count = len(failed_snapshots)
                update_source_status(
                    data_source_id, 'ready',
                    f'Tiles generated: {event_count:,} events, {total_snapshots - failed_count}/{total_snapshots} timelapse ({failed_count} failed)'
                )
            else:
                update_source_status(
                    data_source_id, 'ready',
                    f'Tiles generated: {event_count:,} events, {total_snapshots} timelapse snapshots'
                )

        finally:
            Path(tmp_path).unlink(missing_ok=True)

    except Exception as e:
        update_source_status(data_source_id, 'error', str(e))
    finally:
        _running_tasks.pop(data_source_id, None)


def export_geojson_for_source_until_date(data_source_id: int, output_path: str, date_to: str) -> int:
    """Export events for a specific data source up to a date to GeoJSON.

    Used for generating timelapse snapshots.
    """
    db = SessionLocal()
    try:
        events = db.query(DrugEvent).filter(
            DrugEvent.data_source_id == data_source_id,
            DrugEvent.event_date <= date_to
        ).all()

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

        return len(features)
    finally:
        db.close()


def generate_single_timelapse_snapshot(
    data_source_id: int,
    snapshot_date: datetime,
    timelapse_dir: Path
) -> tuple[str, bool, str]:
    """Generate a single timelapse snapshot (thread-safe).

    Args:
        data_source_id: ID of the data source
        snapshot_date: Date for the snapshot
        timelapse_dir: Directory to store timelapse mbtiles

    Returns:
        Tuple of (date_str, success, message)
    """
    date_str = snapshot_date.strftime("%Y-%m-%d")
    snapshot_tiles = timelapse_dir / f"{date_str}.mbtiles"

    # Each thread needs its own temp file
    with tempfile.NamedTemporaryFile(mode='w', suffix='.geojson', delete=False) as tmp:
        tmp_path = tmp.name

    try:
        # Export events up to this date
        snapshot_count = export_geojson_for_source_until_date(
            data_source_id, tmp_path, date_str
        )

        if snapshot_count > 0:
            success, message = run_tippecanoe(tmp_path, str(snapshot_tiles))
            return (date_str, success, message if not success else f"{snapshot_count} events")
        else:
            return (date_str, True, "0 events (skipped)")

    except Exception as e:
        return (date_str, False, str(e))
    finally:
        Path(tmp_path).unlink(missing_ok=True)


def start_tile_generation_with_timelapse(data_source_id: int, include_timelapse: bool = True) -> bool:
    """Start tile generation with optional timelapse in the background.

    Args:
        data_source_id: ID of data source to generate tiles for
        include_timelapse: Whether to also generate timelapse snapshots

    Returns:
        True if started, False if already running
    """
    existing = _running_tasks.get(data_source_id)
    if existing and existing.is_alive():
        return False

    if include_timelapse:
        target = generate_tiles_with_timelapse
    else:
        target = generate_tiles_for_source

    thread = threading.Thread(
        target=target,
        args=(data_source_id,),
        daemon=True
    )
    _running_tasks[data_source_id] = thread
    thread.start()

    return True
