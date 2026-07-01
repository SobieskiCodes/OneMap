import os
from pathlib import Path

from sqlalchemy import create_engine, Column, Integer, String, Float, Text, ForeignKey
from sqlalchemy.orm import sessionmaker, declarative_base, relationship

# Data directory for databases (configurable via env var)
# Use absolute path relative to this file's location
_APP_DIR = Path(__file__).parent.parent  # backend/
DATA_DIR = Path(os.getenv("DATA_DIR", str(_APP_DIR / "data")))
DATA_DIR.mkdir(exist_ok=True)

# Database URL - supports env var override for deployment
DEFAULT_DB = DATA_DIR / "onemap.db"
DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_DB}")

engine = create_engine(
    DATABASE_URL,
    connect_args={
        "check_same_thread": False,
        "timeout": 30,  # Wait up to 30 seconds for locks to clear
    },
    pool_pre_ping=True,  # Check connection health before using
)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def enable_wal_mode():
    """Enable WAL mode for better concurrency."""
    from sqlalchemy import text
    with engine.connect() as conn:
        conn.execute(text("PRAGMA journal_mode=WAL"))
        conn.execute(text("PRAGMA busy_timeout=30000"))  # 30 second timeout
        conn.commit()
Base = declarative_base()


def get_db():
    """Dependency for getting database sessions."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db():
    """Initialize database tables."""
    Base.metadata.create_all(bind=engine)
    # Enable WAL mode for better concurrent access
    enable_wal_mode()


def migrate_db():
    """Run any pending migrations."""
    from sqlalchemy import text

    with engine.connect() as conn:
        # Check if status column exists in data_sources
        result = conn.execute(text("PRAGMA table_info(data_sources)"))
        columns = [row[1] for row in result.fetchall()]

        if 'status' not in columns:
            conn.execute(text("ALTER TABLE data_sources ADD COLUMN status VARCHAR(20) DEFAULT 'ready'"))
            conn.commit()

        if 'status_message' not in columns:
            conn.execute(text("ALTER TABLE data_sources ADD COLUMN status_message TEXT"))
            conn.commit()

        # Create tile_sets table if it doesn't exist
        conn.execute(text("""
            CREATE TABLE IF NOT EXISTS tile_sets (
                id INTEGER PRIMARY KEY,
                data_source_id INTEGER NOT NULL UNIQUE,
                file_path TEXT NOT NULL,
                event_count INTEGER NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                min_zoom INTEGER NOT NULL DEFAULT 0,
                max_zoom INTEGER NOT NULL DEFAULT 14,
                file_size_bytes INTEGER,
                FOREIGN KEY (data_source_id) REFERENCES data_sources(id) ON DELETE CASCADE
            )
        """))
        conn.commit()
