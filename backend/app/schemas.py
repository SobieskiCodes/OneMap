from pydantic import BaseModel
from typing import Optional, List


class DataSourceBase(BaseModel):
    name: str
    source_type: str
    connection_str: str
    enabled: bool = True


class DataSourceCreate(DataSourceBase):
    pass


class DataSourceUpdate(BaseModel):
    name: Optional[str] = None
    enabled: Optional[bool] = None


class DataSource(DataSourceBase):
    id: int
    created_at: str
    event_count: Optional[int] = None
    status: str = 'pending'  # pending, generating, ready, error
    status_message: Optional[str] = None
    tiles_ready: bool = False  # Whether main tile files exist
    timelapse_ready: bool = False  # Whether timelapse tile snapshots exist

    class Config:
        from_attributes = True


class DrugEventBase(BaseModel):
    ndc_code: str
    drug_name: str
    manufacturer: str
    batch_lot: Optional[str] = None
    event_type: str
    entity_name: str
    entity_type: str
    latitude: float
    longitude: float
    city: Optional[str] = None
    state: Optional[str] = None
    event_date: str
    quantity: Optional[int] = None
    data_source_id: Optional[int] = None


class DrugEvent(DrugEventBase):
    id: int

    class Config:
        from_attributes = True


class EventsResponse(BaseModel):
    events: List[DrugEvent]
    total: int
    page: int
    per_page: int


class HeatmapPoint(BaseModel):
    lat: float
    lng: float
    weight: float


class EventStats(BaseModel):
    total_events: int
    unique_drugs: int
    unique_manufacturers: int
    unique_entities: int
    entity_type_counts: dict[str, int] = {}
    event_type_counts: dict[str, int] = {}


class DateRange(BaseModel):
    min_date: str
    max_date: str
