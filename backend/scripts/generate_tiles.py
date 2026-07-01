"""
Generate vector tiles from OneMap database using tippecanoe.

Usage:
    python -m scripts.generate_tiles --db onemap.db --data-source-id 1
    python -m scripts.generate_tiles --db onemap-large.db --data-source-id 2 --timelapse

Requires tippecanoe to be installed (via Docker or native).
"""
import argparse
import json
import os
import shutil
import subprocess
import tempfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Callable, Optional

from sqlalchemy import create_engine, func
from sqlalchemy.orm import sessionmaker

# Add parent to path for imports
import sys
sys.path.insert(0, str(Path(__file__).parent.parent))

from app.models import DrugEvent
from app.database import Base


def export_geojson(
    db_path: str,
    output_path: str,
    date_to: Optional[datetime] = None,
    on_progress: Optional[Callable[[str], None]] = None,
) -> int:
    """Export events to GeoJSON FeatureCollection.

    Args:
        db_path: Path to SQLite database
        output_path: Path for output GeoJSON file
        date_to: Optional cutoff date (for timelapse snapshots)
        on_progress: Optional callback for progress messages

    Returns:
        Number of events exported
    """
    engine = create_engine(f"sqlite:///{db_path}")
    Session = sessionmaker(bind=engine)
    db = Session()

    query = db.query(DrugEvent)
    if date_to:
        query = query.filter(DrugEvent.event_date <= date_to.isoformat())

    events = query.all()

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

    if on_progress:
        on_progress(f"Exported {len(features):,} events to GeoJSON")

    db.close()
    return len(features)


def run_tippecanoe(
    geojson_path: str,
    output_path: str,
    use_docker: bool = True,
    on_progress: Optional[Callable[[str], None]] = None,
):
    """Run tippecanoe to generate .mbtiles from GeoJSON.

    Args:
        geojson_path: Path to input GeoJSON file
        output_path: Path for output .mbtiles file
        use_docker: Whether to use Docker (required on Windows)
        on_progress: Optional callback for progress messages
    """
    if on_progress:
        on_progress(f"Generating tiles: {output_path}")

    # Ensure output directory exists
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)

    if use_docker:
        # Convert paths to Docker-friendly format
        # Mount the parent directory and use relative paths inside container
        work_dir = Path(geojson_path).parent.absolute()
        geojson_name = Path(geojson_path).name
        output_name = Path(output_path).name

        # If output is in different directory, we need to handle that
        output_dir = Path(output_path).parent.absolute()

        cmd = [
            "docker", "run", "--rm",
            "-v", f"{work_dir}:/input",
            "-v", f"{output_dir}:/output",
            "tippecanoe:local",
            "tippecanoe",
            "-o", f"/output/{output_name}",
            "-z", "14",              # Max zoom level
            "-Z", "0",               # Min zoom level
            "-r1",                   # Don't drop features, cluster them all
            "--cluster-distance=60", # Cluster points within 60px
            "--cluster-maxzoom=12",  # Stop clustering at zoom 13+ for individual points
            "--accumulate-attribute=quantity:sum",
            "--force",
            "--no-tile-size-limit",  # Allow larger tiles to preserve all data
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

    if on_progress:
        on_progress(f"Running: {' '.join(cmd[:5])}...")

    result = subprocess.run(cmd, capture_output=True, text=True)

    if result.returncode != 0:
        raise RuntimeError(f"tippecanoe failed: {result.stderr}")

    if on_progress:
        on_progress(f"Generated: {output_path}")


def get_date_range(db_path: str) -> tuple[datetime, datetime]:
    """Get min and max event dates from database."""
    engine = create_engine(f"sqlite:///{db_path}")
    Session = sessionmaker(bind=engine)
    db = Session()

    min_date = db.query(func.min(DrugEvent.event_date)).scalar()
    max_date = db.query(func.max(DrugEvent.event_date)).scalar()

    db.close()

    return (
        datetime.fromisoformat(min_date[:10]) if min_date else datetime.now(),
        datetime.fromisoformat(max_date[:10]) if max_date else datetime.now(),
    )


def generate_timelapse_dates(min_date: datetime, max_date: datetime) -> list[tuple[datetime, str]]:
    """Generate timelapse snapshot dates with adaptive granularity.

    - Last month: daily
    - Last year: weekly
    - Older: monthly

    Returns list of (date, label) tuples.
    """
    snapshots = []
    current = min_date

    while current <= max_date:
        # Determine granularity based on how recent this date is
        days_from_max = (max_date - current).days

        if days_from_max <= 30:
            # Last month: daily
            step = timedelta(days=1)
        elif days_from_max <= 365:
            # Last year: weekly
            step = timedelta(days=7)
        else:
            # Older: monthly (roughly)
            step = timedelta(days=30)

        label = current.strftime("%Y-%m-%d")
        snapshots.append((current, label))

        current += step

    # Always include max date
    if snapshots[-1][0] < max_date:
        snapshots.append((max_date, max_date.strftime("%Y-%m-%d")))

    return snapshots


def generate_tiles(
    db_path: str,
    data_source_id: int,
    output_dir: str = "tiles",
    use_docker: bool = True,
    include_timelapse: bool = False,
    on_progress: Optional[Callable[[float, str], None]] = None,
):
    """Generate vector tiles for a data source.

    Args:
        db_path: Path to SQLite database
        data_source_id: Data source ID (for organizing output)
        output_dir: Base output directory for tiles
        use_docker: Whether to use Docker for tippecanoe
        include_timelapse: Whether to generate timelapse snapshots
        on_progress: Callback with (progress 0-1, message)
    """
    def log(msg: str):
        if on_progress:
            on_progress(-1, msg)  # -1 = indeterminate progress
        else:
            print(msg)

    # Setup output paths
    ds_dir = Path(output_dir) / str(data_source_id)
    ds_dir.mkdir(parents=True, exist_ok=True)

    main_tiles = ds_dir / "events.mbtiles"
    timelapse_dir = ds_dir / "timelapse"

    # Create temp directory for GeoJSON
    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp_path = Path(tmp_dir)

        # Step 1: Generate main tileset (all data)
        log("Step 1/2: Generating main tileset...")
        if on_progress:
            on_progress(0.1, "Exporting all events to GeoJSON...")

        geojson_path = tmp_path / "events.geojson"
        event_count = export_geojson(db_path, str(geojson_path), on_progress=log)

        if on_progress:
            on_progress(0.2, f"Running tippecanoe on {event_count:,} events...")

        run_tippecanoe(str(geojson_path), str(main_tiles), use_docker=use_docker, on_progress=log)

        if on_progress:
            on_progress(0.5, "Main tileset complete")

        # Step 2: Generate timelapse snapshots (if requested)
        if include_timelapse:
            log("Step 2/2: Generating timelapse snapshots...")
            timelapse_dir.mkdir(parents=True, exist_ok=True)

            min_date, max_date = get_date_range(db_path)
            snapshots = generate_timelapse_dates(min_date, max_date)

            log(f"Generating {len(snapshots)} timelapse snapshots...")

            for i, (snapshot_date, label) in enumerate(snapshots):
                progress = 0.5 + (0.5 * i / len(snapshots))
                if on_progress:
                    on_progress(progress, f"Timelapse: {label}")

                snapshot_geojson = tmp_path / f"snapshot_{label}.geojson"
                snapshot_tiles = timelapse_dir / f"{label}.mbtiles"

                # Export events up to this date
                export_geojson(db_path, str(snapshot_geojson), date_to=snapshot_date)

                # Generate tiles
                try:
                    run_tippecanoe(
                        str(snapshot_geojson),
                        str(snapshot_tiles),
                        use_docker=use_docker
                    )
                except RuntimeError as e:
                    log(f"Warning: Failed to generate {label}: {e}")

                # Clean up intermediate file
                snapshot_geojson.unlink(missing_ok=True)
        else:
            log("Step 2/2: Skipping timelapse (use --timelapse to enable)")

    if on_progress:
        on_progress(1.0, "Tile generation complete")

    log(f"Output: {ds_dir}")
    log(f"  - Main tileset: {main_tiles}")
    if include_timelapse:
        log(f"  - Timelapse: {timelapse_dir}/ ({len(list(timelapse_dir.glob('*.mbtiles')))} files)")


def main():
    parser = argparse.ArgumentParser(description="Generate vector tiles from OneMap database")
    parser.add_argument("--db", required=True, help="Path to SQLite database")
    parser.add_argument("--data-source-id", type=int, required=True, help="Data source ID")
    parser.add_argument("--output", default="tiles", help="Output directory (default: tiles)")
    parser.add_argument("--timelapse", action="store_true", help="Generate timelapse snapshots")
    parser.add_argument("--no-docker", action="store_true", help="Use native tippecanoe instead of Docker")

    args = parser.parse_args()

    def progress_callback(progress: float, message: str):
        if progress >= 0:
            pct = int(progress * 100)
            print(f"[{pct:3d}%] {message}")
        else:
            print(f"       {message}")

    generate_tiles(
        db_path=args.db,
        data_source_id=args.data_source_id,
        output_dir=args.output,
        use_docker=not args.no_docker,
        include_timelapse=args.timelapse,
        on_progress=progress_callback,
    )


if __name__ == "__main__":
    main()
