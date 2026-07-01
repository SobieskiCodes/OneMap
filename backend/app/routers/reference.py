from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from sqlalchemy import func
from typing import List

from ..database import get_db
from ..models import DrugEvent, DataSource

router = APIRouter(prefix="/api/ref", tags=["reference"])


@router.get("/drugs", response_model=List[str])
def get_drugs(db: Session = Depends(get_db)):
    """Get distinct drug names from enabled data sources only."""
    # Get IDs of disabled sources
    disabled_ids = db.query(DataSource.id).filter(DataSource.enabled == False)

    # Query drugs excluding those from disabled sources
    query = db.query(DrugEvent.drug_name).distinct()
    query = query.filter(
        (DrugEvent.data_source_id.is_(None)) | (~DrugEvent.data_source_id.in_(disabled_ids))
    )
    results = query.order_by(DrugEvent.drug_name).all()
    return [r[0] for r in results]


@router.get("/entity-types", response_model=List[str])
def get_entity_types():
    """Get entity type enum values."""
    return ["manufacturer", "distributor", "pharmacy", "hospital"]


@router.get("/event-types", response_model=List[str])
def get_event_types():
    """Get event type enum values."""
    return ["manufactured", "shipped", "received", "dispensed"]
