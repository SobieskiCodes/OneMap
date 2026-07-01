"""API endpoints for generating fake test data.

These endpoints create fake data sources that work exactly like any other source -
they can be toggled on/off and deleted via the UI.
"""
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from datetime import datetime
from typing import Optional

from ..database import get_db
from ..models import DataSource, DrugEvent
from .. import schemas
from ..tasks import start_tile_generation
from ..generate_data import generate_events, list_profiles, get_profile_info, PROFILES

router = APIRouter(prefix="/api/generate", tags=["generate"])


@router.get("/profiles")
def get_available_profiles():
    """List available fake data profiles.

    Returns information about each profile including target event count and date range.
    """
    return {
        "profiles": list_profiles(),
        "description": "Use POST /api/generate/fake-data?profile=<name> to create a data source with fake events.",
    }


@router.get("/profiles/{profile}")
def get_profile_details(profile: str):
    """Get details about a specific profile."""
    if profile not in PROFILES:
        raise HTTPException(
            status_code=404,
            detail=f"Profile '{profile}' not found. Available: {', '.join(PROFILES.keys())}",
        )
    return get_profile_info(profile)


@router.post("/fake-data", response_model=schemas.DataSource)
def create_fake_data_source(
    profile: str = Query("demo", description="Profile: demo, medium, large, stress"),
    name: Optional[str] = Query(None, description="Name for the data source (default: auto-generated)"),
    db: Session = Depends(get_db),
):
    """Generate a fake data source with synthetic supply chain events.

    This creates a proper DataSource that appears in the UI and can be:
    - Toggled on/off to show/hide its events
    - Deleted to remove all its events

    **Profiles:**
    - `demo`: ~70k events (2023-2025) - good for development
    - `medium`: ~250k events (2022-2025) - moderate load testing
    - `large`: ~500k events (2021-2025) - performance testing
    - `stress`: ~1M events (2020-2025) - stress testing

    **Note:** Large profiles can take a while to generate. The endpoint will return
    after events are created but before tile generation completes.
    """
    if profile not in PROFILES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid profile '{profile}'. Available: {', '.join(PROFILES.keys())}",
        )

    profile_info = get_profile_info(profile)

    # Generate source name if not provided
    if not name:
        name = f"Generated {profile.title()} Data"

    # Create the data source record
    db_source = DataSource(
        name=name,
        source_type="generated",
        connection_str=f"profile={profile}",
        enabled=True,
        created_at=datetime.now().isoformat(),
        status='pending',
        status_message=f"Generating ~{profile_info['target_events']:,} events...",
    )
    db.add(db_source)
    db.flush()  # Get the ID

    # Generate and insert events in batches
    batch_size = 5000
    batch = []
    event_count = 0

    for event in generate_events(profile):
        event["data_source_id"] = db_source.id
        batch.append(event)
        event_count += 1

        if len(batch) >= batch_size:
            db.bulk_insert_mappings(DrugEvent, batch)
            batch = []

            # Update status periodically
            if event_count % 50000 == 0:
                db_source.status_message = f"Generated {event_count:,} events..."
                db.commit()

    # Insert remaining events
    if batch:
        db.bulk_insert_mappings(DrugEvent, batch)

    # Update status and kick off tile generation
    db_source.status = 'generating'
    db_source.status_message = f'Generated {event_count:,} events. Starting tile generation...'
    db.commit()
    db.refresh(db_source)

    # Start tile generation in background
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


@router.delete("/fake-data/all")
def delete_all_generated_sources(db: Session = Depends(get_db)):
    """Delete all generated (fake) data sources.

    Convenience endpoint for cleaning up test data. Only deletes sources
    where source_type='generated'.
    """
    from ..tasks import delete_tile_set

    sources = db.query(DataSource).filter(DataSource.source_type == "generated").all()

    if not sources:
        return {"message": "No generated data sources found", "deleted_count": 0}

    deleted_count = 0
    total_events = 0

    for source in sources:
        # Delete events
        events_deleted = db.query(DrugEvent).filter(
            DrugEvent.data_source_id == source.id
        ).delete()
        total_events += events_deleted

        # Delete tiles
        delete_tile_set(source.id)

        # Delete source
        db.delete(source)
        deleted_count += 1

    db.commit()

    return {
        "message": f"Deleted {deleted_count} generated data source(s)",
        "deleted_count": deleted_count,
        "events_deleted": total_events,
    }
