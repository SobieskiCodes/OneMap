FROM python:3.12-slim

# Install build dependencies
RUN apt-get update && apt-get install -y \
    curl gnupg2 unixodbc-dev git build-essential libsqlite3-dev zlib1g-dev \
    && rm -rf /var/lib/apt/lists/*

# Install Microsoft ODBC driver (using new GPG key method)
RUN curl -fsSL https://packages.microsoft.com/keys/microsoft.asc | gpg --dearmor -o /usr/share/keyrings/microsoft-prod.gpg \
    && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/microsoft-prod.gpg] https://packages.microsoft.com/debian/12/prod bookworm main" > /etc/apt/sources.list.d/mssql-release.list \
    && apt-get update \
    && ACCEPT_EULA=Y apt-get install -y msodbcsql18 \
    && rm -rf /var/lib/apt/lists/*

# Install tippecanoe (baked in, no Docker-in-Docker needed)
RUN git clone https://github.com/felt/tippecanoe.git \
    && cd tippecanoe && make -j && make install \
    && cd .. && rm -rf tippecanoe

WORKDIR /app

# Configure Artifact Keeper for pip
ARG ARTIFACT_KEEPER_TOKEN
ENV PIP_INDEX_URL=https://svc-onemap:${ARTIFACT_KEEPER_TOKEN}@artifacts.domain.com/simple/

# Install Python dependencies
COPY pyproject.toml .
RUN pip install --no-cache-dir -e .

# Copy application code
COPY app/ app/

# Create data directories (will be mounted as PVC in K8s)
RUN mkdir -p /app/data /app/tiles

# Environment variables
ENV DATA_DIR=/app/data
ENV TILES_DIR=/app/tiles
# tippecanoe is installed natively, no Docker needed
ENV TIPPECANOE_USE_DOCKER=false

EXPOSE 8000

# Run as non-root user
RUN useradd -m appuser && chown -R appuser:appuser /app
USER appuser

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
