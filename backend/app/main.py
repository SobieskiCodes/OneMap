from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .database import init_db, migrate_db
from .routers import events, reference, sources, tiles, debug, generate

app = FastAPI(
    title="OneMap API",
    description="Pharmaceutical Track & Trace API",
    version="0.1.0",
)

# CORS middleware for frontend development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://localhost:5174", "http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Length"],  # Allow browser to read Content-Length for progress tracking
)

# Include routers
app.include_router(events.router)
app.include_router(reference.router)
app.include_router(sources.router)
app.include_router(tiles.router)
app.include_router(debug.router)
app.include_router(generate.router)


@app.on_event("startup")
def startup_event():
    """Initialize database on startup."""
    init_db()
    migrate_db()

    # Sync tiles on disk with database (handles orphaned tiles, missing records)
    from .tasks import sync_tiles_with_database
    sync_tiles_with_database()


@app.get("/api/health")
def health_check():
    """Health check endpoint."""
    return {"status": "healthy", "service": "onemap-api"}


@app.get("/")
def root():
    """Root endpoint with API info."""
    return {
        "name": "OneMap API",
        "version": "0.1.0",
        "docs": "/docs",
    }
