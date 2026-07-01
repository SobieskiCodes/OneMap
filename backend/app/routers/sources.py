from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Form, Query
from sqlalchemy.orm import Session
from sqlalchemy import func
from typing import List, Optional
from datetime import datetime
from pydantic import BaseModel
import csv
import io
import sqlite3
import tempfile
import os

from ..database import get_db
from ..models import DataSource, DrugEvent
from .. import schemas
from ..tasks import start_tile_generation


class SQLServerConnection(BaseModel):
    """Connection parameters for SQL Server / Azure SQL Database."""
    name: str
    server: str  # e.g., myserver.database.windows.net
    database: str
    table: str  # Table name to import from
    port: int = 1433
    query: Optional[str] = None  # Optional custom query instead of table

    # Authentication options
    auth_type: str = "sql"  # "sql" or "azure_ad"

    # SQL Auth fields
    username: Optional[str] = None
    password: Optional[str] = None

    # Azure AD Service Principal fields
    tenant_id: Optional[str] = None
    client_id: Optional[str] = None
    client_secret: Optional[str] = None


def build_sqlserver_connection_string(conn: SQLServerConnection) -> str:
    """Build the appropriate connection string based on auth type."""

    if conn.auth_type == "azure_ad":
        # Azure AD Service Principal authentication
        # Requires tenant_id, client_id, client_secret
        if not all([conn.tenant_id, conn.client_id, conn.client_secret]):
            raise ValueError("Azure AD auth requires tenant_id, client_id, and client_secret")

        # Get access token from Azure AD
        import urllib.request
        import urllib.parse
        import json

        token_url = f"https://login.microsoftonline.com/{conn.tenant_id}/oauth2/v2.0/token"
        token_data = urllib.parse.urlencode({
            "grant_type": "client_credentials",
            "client_id": conn.client_id,
            "client_secret": conn.client_secret,
            "scope": "https://database.windows.net/.default"
        }).encode()

        req = urllib.request.Request(token_url, data=token_data)
        try:
            with urllib.request.urlopen(req, timeout=30) as response:
                token_response = json.loads(response.read().decode())
                access_token = token_response["access_token"]
        except Exception as e:
            raise ValueError(f"Failed to get Azure AD token: {str(e)}")

        # Connection string with access token
        connection_string = (
            f"Driver={{ODBC Driver 18 for SQL Server}};"
            f"Server=tcp:{conn.server},{conn.port};"
            f"Database={conn.database};"
            f"Encrypt=yes;"
            f"TrustServerCertificate=no;"
            f"Connection Timeout=30;"
        )

        return connection_string, {"AccessToken": access_token}

    else:
        # SQL Authentication (username/password)
        if not conn.username or not conn.password:
            raise ValueError("SQL auth requires username and password")

        connection_string = (
            f"Driver={{ODBC Driver 18 for SQL Server}};"
            f"Server=tcp:{conn.server},{conn.port};"
            f"Database={conn.database};"
            f"Uid={conn.username};"
            f"Pwd={conn.password};"
            f"Encrypt=yes;"
            f"TrustServerCertificate=no;"
            f"Connection Timeout=30;"
        )

        return connection_string, None

router = APIRouter(prefix="/api/sources", tags=["data_sources"])


@router.get("", response_model=List[schemas.DataSource])
def list_sources(db: Session = Depends(get_db)):
    """Get all data sources with event counts. Status reflects actual tile availability from DB."""
    from pathlib import Path
    from ..models import TileSet

    # Tile directory (for filesystem verification)
    _APP_DIR = Path(__file__).parent.parent.parent
    TILES_DIR = Path(os.getenv("TILES_DIR", str(_APP_DIR / "tiles")))

    sources = db.query(DataSource).all()

    result = []
    for source in sources:
        event_count = db.query(func.count(DrugEvent.id)).filter(
            DrugEvent.data_source_id == source.id
        ).scalar() or 0

        # Check tile status from database first
        tile_set = db.query(TileSet).filter(TileSet.data_source_id == source.id).first()

        # Verify tiles exist on disk (DB is source of truth, but validate)
        if tile_set:
            tile_path = Path(tile_set.file_path)
            tiles_exist = tile_path.exists()
            # If DB says we have tiles but file is missing, clean up DB record
            if not tiles_exist:
                db.delete(tile_set)
                db.commit()
                tile_set = None
        else:
            # Legacy: check filesystem for tiles not in DB
            tile_path = TILES_DIR / str(source.id) / "events.mbtiles"
            tiles_exist = tile_path.exists()
            # If file exists but not in DB, register it
            if tiles_exist:
                from ..tasks import register_tile_set
                register_tile_set(source.id, str(tile_path), event_count)
                tile_set = db.query(TileSet).filter(TileSet.data_source_id == source.id).first()

        tiles_ready = tile_set is not None

        # Check for timelapse tiles
        timelapse_dir = TILES_DIR / str(source.id) / "timelapse"
        timelapse_ready = timelapse_dir.exists() and any(timelapse_dir.glob("*.mbtiles"))

        # Auto-correct status based on tile reality
        # But don't override 'generating' if a task is actually running
        from ..tasks import get_task_status
        task_running = get_task_status(source.id) == "running"

        actual_status = source.status or 'pending'
        if actual_status == 'ready' and not tiles_ready:
            actual_status = 'pending'
            source.status = 'pending'
            source.status_message = 'Tiles not found - regeneration needed'
            db.commit()
        elif actual_status == 'pending' and tiles_ready:
            actual_status = 'ready'
            source.status = 'ready'
            source.status_message = None
            db.commit()
        elif actual_status == 'generating' and tiles_ready and not task_running:
            # Only auto-correct stale 'generating' status (e.g., after server restart)
            # If a task is actually running, keep showing 'generating'
            actual_status = 'ready'
            source.status = 'ready'
            source.status_message = None
            db.commit()

        source_dict = {
            "id": source.id,
            "name": source.name,
            "source_type": source.source_type,
            "connection_str": source.connection_str,
            "enabled": source.enabled,
            "created_at": source.created_at,
            "event_count": event_count,
            "status": actual_status,
            "status_message": source.status_message,
            "tiles_ready": tiles_ready,
            "timelapse_ready": timelapse_ready,
        }
        result.append(schemas.DataSource(**source_dict))

    return result


@router.post("", response_model=schemas.DataSource)
def create_source(source: schemas.DataSourceCreate, db: Session = Depends(get_db)):
    """Create a new data source."""
    db_source = DataSource(
        name=source.name,
        source_type=source.source_type,
        connection_str=source.connection_str,
        enabled=source.enabled,
        created_at=datetime.now().isoformat(),
        status='pending',
    )
    db.add(db_source)
    db.commit()
    db.refresh(db_source)

    return schemas.DataSource(
        id=db_source.id,
        name=db_source.name,
        source_type=db_source.source_type,
        connection_str=db_source.connection_str,
        enabled=db_source.enabled,
        created_at=db_source.created_at,
        event_count=0,
        status=db_source.status,
        status_message=db_source.status_message,
    )


@router.get("/{source_id}", response_model=schemas.DataSource)
def get_source(source_id: int, db: Session = Depends(get_db)):
    """Get a single data source by ID."""
    source = db.query(DataSource).filter(DataSource.id == source_id).first()
    if not source:
        raise HTTPException(status_code=404, detail="Data source not found")

    event_count = db.query(func.count(DrugEvent.id)).filter(
        DrugEvent.data_source_id == source.id
    ).scalar() or 0

    return schemas.DataSource(
        id=source.id,
        name=source.name,
        source_type=source.source_type,
        connection_str=source.connection_str,
        enabled=source.enabled,
        created_at=source.created_at,
        event_count=event_count,
        status=source.status or 'pending',
        status_message=source.status_message,
    )


@router.patch("/{source_id}", response_model=schemas.DataSource)
def update_source(source_id: int, update: schemas.DataSourceUpdate, db: Session = Depends(get_db)):
    """Update a data source (name and/or enabled status)."""
    source = db.query(DataSource).filter(DataSource.id == source_id).first()
    if not source:
        raise HTTPException(status_code=404, detail="Data source not found")
    
    if update.name is not None:
        source.name = update.name
    if update.enabled is not None:
        source.enabled = update.enabled
    
    db.commit()
    db.refresh(source)

    event_count = db.query(func.count(DrugEvent.id)).filter(
        DrugEvent.data_source_id == source.id
    ).scalar() or 0

    return schemas.DataSource(
        id=source.id,
        name=source.name,
        source_type=source.source_type,
        connection_str=source.connection_str,
        enabled=source.enabled,
        created_at=source.created_at,
        event_count=event_count,
        status=source.status or 'pending',
        status_message=source.status_message,
    )


@router.delete("/{source_id}")
def delete_source(source_id: int, db: Session = Depends(get_db)):
    """Delete a data source, its events, and its tiles."""
    from ..tasks import delete_tile_set

    source = db.query(DataSource).filter(DataSource.id == source_id).first()
    if not source:
        raise HTTPException(status_code=404, detail="Data source not found")

    # Delete all events associated with this source first
    from ..models import DrugEvent
    deleted_events = db.query(DrugEvent).filter(DrugEvent.data_source_id == source_id).delete()

    # Delete tiles using the tile tracking system
    tiles_deleted = delete_tile_set(source_id)

    # Delete the source itself (cascade will also delete TileSet record if still present)
    db.delete(source)
    db.commit()

    return {
        "message": f"Data source deleted along with {deleted_events} events" + (" and tiles" if tiles_deleted else ""),
        "id": source_id
    }


EXPECTED_COLUMNS = [
    "ndc_code", "drug_name", "manufacturer", "batch_lot", "event_type",
    "entity_name", "entity_type", "latitude", "longitude", "city", "state",
    "event_date", "quantity",
]


def _row_to_event(row: dict, data_source_id: int) -> DrugEvent:
    """Convert a dict row into a DrugEvent ORM object."""
    return DrugEvent(
        ndc_code=str(row.get("ndc_code", "")),
        drug_name=str(row.get("drug_name", "")),
        manufacturer=str(row.get("manufacturer", "")),
        batch_lot=row.get("batch_lot") or None,
        event_type=str(row.get("event_type", "")),
        entity_name=str(row.get("entity_name", "")),
        entity_type=str(row.get("entity_type", "")),
        latitude=float(row.get("latitude", 0)),
        longitude=float(row.get("longitude", 0)),
        city=row.get("city") or None,
        state=row.get("state") or None,
        event_date=str(row.get("event_date", "")),
        quantity=int(row["quantity"]) if row.get("quantity") else None,
        data_source_id=data_source_id,
    )


@router.post("/upload/csv", response_model=schemas.DataSource)
async def upload_csv(
    name: str = Form(...),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """Upload a CSV file as a new data source."""
    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(status_code=400, detail="File must be a .csv file")

    contents = await file.read()
    try:
        text = contents.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="File must be UTF-8 encoded")

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise HTTPException(status_code=400, detail="CSV file is empty or has no headers")

    missing = [col for col in EXPECTED_COLUMNS if col not in reader.fieldnames]
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"CSV missing required columns: {', '.join(missing)}",
        )

    db_source = DataSource(
        name=name,
        source_type="csv",
        connection_str=file.filename,
        enabled=True,
        created_at=datetime.now().isoformat(),
        status='pending',
    )
    db.add(db_source)
    db.flush()

    event_count = 0
    for row in reader:
        try:
            event = _row_to_event(row, db_source.id)
            db.add(event)
            event_count += 1
        except (ValueError, KeyError):
            continue

    # Data imported - start tile generation in background
    db_source.status = 'generating'
    db_source.status_message = 'Starting tile generation...'
    db.commit()
    db.refresh(db_source)

    # Kick off tile generation
    start_tile_generation(db_source.id)

    return schemas.DataSource(
        id=db_source.id,
        name=db_source.name,
        source_type=db_source.source_type,
        connection_str=db_source.connection_str,
        enabled=db_source.enabled,
        created_at=db_source.created_at,
        event_count=event_count,
        status=db_source.status,
        status_message=db_source.status_message,
    )


@router.post("/upload/sqlite", response_model=schemas.DataSource)
async def upload_sqlite(
    name: str = Form(...),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
):
    """Upload a SQLite database file as a new data source."""
    if not file.filename or not file.filename.lower().endswith((".db", ".sqlite")):
        raise HTTPException(status_code=400, detail="File must be a .db or .sqlite file")

    contents = await file.read()

    tmp_fd, tmp_path = tempfile.mkstemp(suffix=".db")
    try:
        os.write(tmp_fd, contents)
        os.close(tmp_fd)

        conn = sqlite3.connect(tmp_path)
        conn.row_factory = sqlite3.Row
        cursor = conn.cursor()

        try:
            cursor.execute("SELECT * FROM drug_events")
        except sqlite3.OperationalError:
            conn.close()
            raise HTTPException(
                status_code=400,
                detail="SQLite file must contain a 'drug_events' table",
            )

        rows = cursor.fetchall()
        conn.close()

        if not rows:
            raise HTTPException(status_code=400, detail="The drug_events table is empty")

        db_source = DataSource(
            name=name,
            source_type="sqlite",
            connection_str=file.filename,
            enabled=True,
            created_at=datetime.now().isoformat(),
            status='pending',
        )
        db.add(db_source)
        db.flush()

        event_count = 0
        for row in rows:
            try:
                row_dict = dict(row)
                event = _row_to_event(row_dict, db_source.id)
                db.add(event)
                event_count += 1
            except (ValueError, KeyError):
                continue

        # Data imported - start tile generation in background
        db_source.status = 'generating'
        db_source.status_message = 'Starting tile generation...'
        db.commit()
        db.refresh(db_source)

        # Kick off tile generation
        start_tile_generation(db_source.id)

        return schemas.DataSource(
            id=db_source.id,
            name=db_source.name,
            source_type=db_source.source_type,
            connection_str=db_source.connection_str,
            enabled=db_source.enabled,
            created_at=db_source.created_at,
            event_count=event_count,
            status=db_source.status,
            status_message=db_source.status_message,
        )
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)


@router.post("/connect/sqlserver", response_model=schemas.DataSource)
def connect_sqlserver(conn: SQLServerConnection, db: Session = Depends(get_db)):
    """Connect to SQL Server / Azure SQL Database and import data."""
    try:
        import pyodbc
    except ImportError:
        raise HTTPException(
            status_code=500,
            detail="pyodbc not installed. Run: pip install pyodbc"
        )

    # Build connection string based on auth type
    try:
        connection_string, attrs = build_sqlserver_connection_string(conn)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    try:
        if attrs and "AccessToken" in attrs:
            # Azure AD token auth - need to encode token as bytes
            token = attrs["AccessToken"]
            token_bytes = token.encode("utf-16-le")
            token_struct = bytes([len(token_bytes) & 0xFF, (len(token_bytes) >> 8) & 0xFF]) + token_bytes
            sql_conn = pyodbc.connect(connection_string, attrs_before={1256: token_struct})
        else:
            # SQL auth
            sql_conn = pyodbc.connect(connection_string)
        cursor = sql_conn.cursor()
    except pyodbc.Error as e:
        raise HTTPException(
            status_code=400,
            detail=f"Failed to connect to SQL Server: {str(e)}"
        )

    # Use custom query or select all from table
    query = conn.query if conn.query else f"SELECT * FROM {conn.table}"

    try:
        cursor.execute(query)
        columns = [column[0].lower() for column in cursor.description]
        rows = cursor.fetchall()
    except pyodbc.Error as e:
        sql_conn.close()
        raise HTTPException(
            status_code=400,
            detail=f"Query failed: {str(e)}"
        )
    finally:
        sql_conn.close()

    if not rows:
        raise HTTPException(status_code=400, detail="Query returned no data")

    # Validate columns
    missing = [col for col in EXPECTED_COLUMNS if col not in columns]
    if missing:
        raise HTTPException(
            status_code=400,
            detail=f"Table missing required columns: {', '.join(missing)}. "
                   f"Expected: {', '.join(EXPECTED_COLUMNS)}"
        )

    # Create data source record (store server/db info, not password)
    db_source = DataSource(
        name=conn.name,
        source_type="sqlserver",
        connection_str=f"{conn.server}/{conn.database}/{conn.table}",
        enabled=True,
        created_at=datetime.now().isoformat(),
        status='pending',
    )
    db.add(db_source)
    db.flush()

    # Import rows
    event_count = 0
    for row in rows:
        try:
            row_dict = dict(zip(columns, row))
            event = _row_to_event(row_dict, db_source.id)
            db.add(event)
            event_count += 1
        except (ValueError, KeyError):
            continue

    # Data imported - start tile generation in background
    db_source.status = 'generating'
    db_source.status_message = 'Starting tile generation...'
    db.commit()
    db.refresh(db_source)

    # Kick off tile generation
    start_tile_generation(db_source.id)

    return schemas.DataSource(
        id=db_source.id,
        name=db_source.name,
        source_type=db_source.source_type,
        connection_str=db_source.connection_str,
        enabled=db_source.enabled,
        created_at=db_source.created_at,
        event_count=event_count,
        status=db_source.status,
        status_message=db_source.status_message,
    )


@router.post("/test/sqlserver")
def test_sqlserver_connection(conn: SQLServerConnection):
    """Test SQL Server connection without importing data."""
    try:
        import pyodbc
    except ImportError:
        raise HTTPException(
            status_code=500,
            detail="pyodbc not installed"
        )

    # Build connection string based on auth type
    try:
        connection_string, attrs = build_sqlserver_connection_string(conn)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    try:
        if attrs and "AccessToken" in attrs:
            # Azure AD token auth
            token = attrs["AccessToken"]
            token_bytes = token.encode("utf-16-le")
            token_struct = bytes([len(token_bytes) & 0xFF, (len(token_bytes) >> 8) & 0xFF]) + token_bytes
            sql_conn = pyodbc.connect(connection_string, attrs_before={1256: token_struct})
        else:
            # SQL auth
            sql_conn = pyodbc.connect(connection_string)

        cursor = sql_conn.cursor()

        # Try to get table info
        query = conn.query if conn.query else f"SELECT TOP 1 * FROM {conn.table}"
        cursor.execute(query)
        columns = [column[0].lower() for column in cursor.description]
        cursor.execute(f"SELECT COUNT(*) FROM ({conn.query or f'SELECT * FROM {conn.table}'}) AS subq")
        row_count = cursor.fetchone()[0]

        sql_conn.close()

        # Check for expected columns
        missing = [col for col in EXPECTED_COLUMNS if col not in columns]

        return {
            "success": True,
            "message": "Connection successful",
            "columns": columns,
            "row_count": row_count,
            "missing_columns": missing,
            "ready_to_import": len(missing) == 0
        }
    except pyodbc.Error as e:
        raise HTTPException(
            status_code=400,
            detail=f"Connection failed: {str(e)}"
        )


@router.post("/{source_id}/regenerate-tiles")
def regenerate_tiles(
    source_id: int,
    timelapse: bool = Query(False, description="Also generate timelapse snapshots"),
    db: Session = Depends(get_db),
):
    """Trigger tile regeneration for an existing data source.

    Args:
        source_id: ID of the data source
        timelapse: If true, also generates timelapse tiles for animation
    """
    source = db.query(DataSource).filter(DataSource.id == source_id).first()
    if not source:
        raise HTTPException(status_code=404, detail="Data source not found")

    # Check if actually generating (in-memory task tracker)
    from ..tasks import get_task_status, start_tile_generation_with_timelapse
    task_status = get_task_status(source_id)
    if task_status == "running":
        raise HTTPException(status_code=409, detail="Tile generation already in progress")

    # If DB says 'generating' but no task is running, it's stale - allow regeneration
    # (This can happen after a server restart)

    # Update status and kick off generation
    source.status = 'generating'
    source.status_message = 'Starting tile regeneration...'
    db.commit()

    start_tile_generation_with_timelapse(source_id, include_timelapse=timelapse)

    return {
        "status": "started",
        "message": f"Tile generation started for source {source_id}" + (" with timelapse" if timelapse else ""),
        "source_id": source_id,
        "timelapse": timelapse,
    }
