from sqlalchemy import Column, Integer, String, Float, Text, ForeignKey, Boolean, DateTime
from sqlalchemy.orm import relationship
from datetime import datetime
from .database import Base


class TileSet(Base):
    """Tracks generated tile files for data sources."""
    __tablename__ = "tile_sets"

    id = Column(Integer, primary_key=True, index=True)
    data_source_id = Column(Integer, ForeignKey("data_sources.id", ondelete="CASCADE"), nullable=False, unique=True)
    file_path = Column(Text, nullable=False)  # Absolute path to .mbtiles file
    event_count = Column(Integer, nullable=False, default=0)  # Events included in tiles
    created_at = Column(DateTime, nullable=False, default=datetime.utcnow)
    updated_at = Column(DateTime, nullable=False, default=datetime.utcnow, onupdate=datetime.utcnow)

    # Tile generation metadata
    min_zoom = Column(Integer, nullable=False, default=0)
    max_zoom = Column(Integer, nullable=False, default=14)
    file_size_bytes = Column(Integer, nullable=True)  # Size of .mbtiles file

    data_source = relationship("DataSource", back_populates="tile_set")


class DataSource(Base):
    """Registered data sources for drug events."""
    __tablename__ = "data_sources"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(255), nullable=False)
    source_type = Column(String(50), nullable=False)  # 'sqlite', 'csv', 'api', 'sqlserver'
    connection_str = Column(Text, nullable=False)
    enabled = Column(Boolean, default=True)
    created_at = Column(String(50), nullable=False)

    # State machine for tile generation: pending → generating → ready | error
    status = Column(String(20), nullable=False, default='pending')
    status_message = Column(Text, nullable=True)

    events = relationship("DrugEvent", back_populates="data_source")
    tile_set = relationship("TileSet", back_populates="data_source", uselist=False, cascade="all, delete-orphan")


class DrugEvent(Base):
    """Drug event - a record each time a drug is observed at a location."""
    __tablename__ = "drug_events"

    id = Column(Integer, primary_key=True, index=True)
    ndc_code = Column(String(20), nullable=False, index=True)
    drug_name = Column(String(255), nullable=False, index=True)
    manufacturer = Column(String(255), nullable=False, index=True)
    batch_lot = Column(String(100), nullable=True)
    event_type = Column(String(50), nullable=False)  # 'manufactured', 'shipped', 'received', 'dispensed'
    entity_name = Column(String(255), nullable=False)
    entity_type = Column(String(50), nullable=False, index=True)  # 'manufacturer', 'distributor', 'pharmacy', 'hospital'
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    city = Column(String(100), nullable=True)
    state = Column(String(50), nullable=True)
    event_date = Column(String(50), nullable=False, index=True)  # ISO 8601
    quantity = Column(Integer, nullable=True)
    data_source_id = Column(Integer, ForeignKey("data_sources.id"), nullable=True)

    data_source = relationship("DataSource", back_populates="events")
