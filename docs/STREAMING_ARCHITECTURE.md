# Streaming Architecture for Large-Scale Map Visualization

Technical comparison of data delivery approaches for web-based mapping applications handling 500k-1M+ point datasets.

---

## Problem Statement

When visualizing large geospatial datasets (500k-1M+ points) on web maps, the traditional REST request/response model creates a poor user experience:

- **Blocking download**: User waits for entire payload (10-50MB) before seeing anything
- **Memory spikes**: Entire dataset must be parsed and held in memory at once
- **Timeout risk**: Large responses may exceed server/client timeout thresholds
- **All-or-nothing**: Network interruption wastes the entire transfer

---

## Current Architecture (REST + Batch)

```
┌──────────┐     GET /api/clusters      ┌──────────┐
│ Frontend │ ────────────────────────── │ Backend  │
│          │ <─── 25MB JSON response ── │          │
└──────────┘      (wait 3-8 seconds)    └──────────┘
      │
      ▼
 [Parse entire JSON]
      │
      ▼
 [Render to map]
```

### How It Works Today

1. **Map View**: Single request fetches all clusters for current viewport/zoom
2. **Timelapse**: Pre-fetches ALL time-step snapshots before playback starts
3. **Caching**: React Query caches responses to avoid re-fetching

### Strengths

| Aspect | Benefit |
|--------|---------|
| Simplicity | Standard REST patterns, easy to debug |
| Caching | React Query provides automatic caching, deduplication |
| Tooling | Browser DevTools, API clients work out of the box |
| CDN-friendly | Static responses can be edge-cached |
| Stateless | No connection management, scales horizontally |

### Weaknesses

| Aspect | Issue |
|--------|-------|
| Time to First Render | User sees nothing until entire response downloads |
| Memory | Full dataset in memory during parse + render |
| Perceived Performance | Spinner for 5-10 seconds feels slow |
| Network Sensitivity | Slow connections = long waits |
| Timelapse Startup | Must download ALL snapshots before playback |

### Current Mitigations

- **Vector tiles**: Pre-generated tiles for unfiltered view (no JSON parsing)
- **Server-side clustering**: Reduce point count via geohash aggregation
- **Pagination**: Not used for map (breaks cluster consistency)

---

## Proposed Architecture (Streaming)

```
┌──────────┐    GET /api/clusters/stream     ┌──────────┐
│ Frontend │ ─────────────────────────────── │ Backend  │
│          │ <── chunk 1 (500 clusters) ──── │          │
│  render  │ <── chunk 2 (500 clusters) ──── │          │
│  render  │ <── chunk 3 (500 clusters) ──── │          │
│  render  │ <── ...                         │          │
└──────────┘                                 └──────────┘
```

### Option A: NDJSON Streaming

Newline-Delimited JSON over standard HTTP with chunked transfer encoding.

**Backend (FastAPI):**
```python
from fastapi.responses import StreamingResponse

@router.get("/clusters/stream")
async def stream_clusters(zoom: int, bounds: str):
    async def generate():
        for chunk in query_clusters_in_batches(zoom, bounds, batch_size=500):
            yield json.dumps(chunk) + "\n"

    return StreamingResponse(generate(), media_type="application/x-ndjson")
```

**Frontend:**
```typescript
async function streamClusters(url: string, onChunk: (clusters: Cluster[]) => void) {
  const response = await fetch(url);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop(); // Keep incomplete line in buffer

    for (const line of lines) {
      if (line) onChunk(JSON.parse(line));
    }
  }
}
```

**Pros:**
- Works with standard HTTP (no WebSocket infrastructure)
- Progressive rendering - first clusters appear in <500ms
- Graceful degradation - partial data still useful
- Backpressure handled by TCP

**Cons:**
- No bidirectional communication
- Slightly more complex client parsing
- Harder to cache (streaming response)

---

### Option B: Server-Sent Events (SSE)

Built-in browser API for server-to-client push.

**Backend (FastAPI):**
```python
from sse_starlette.sse import EventSourceResponse

@router.get("/clusters/sse")
async def sse_clusters(zoom: int, bounds: str):
    async def generate():
        for chunk in query_clusters_in_batches(zoom, bounds, batch_size=500):
            yield {"event": "clusters", "data": json.dumps(chunk)}
        yield {"event": "done", "data": ""}

    return EventSourceResponse(generate())
```

**Frontend:**
```typescript
function streamClustersSSE(url: string, onChunk: (clusters: Cluster[]) => void) {
  const source = new EventSource(url);

  source.addEventListener('clusters', (e) => {
    onChunk(JSON.parse(e.data));
  });

  source.addEventListener('done', () => {
    source.close();
  });
}
```

**Pros:**
- Native browser API with auto-reconnect
- Event types allow structured messaging
- Works through most proxies/load balancers

**Cons:**
- Unidirectional only
- Limited to text data (no binary)
- Some corporate proxies buffer SSE

---

### Option C: WebSockets

Full bidirectional communication channel.

**Backend (FastAPI):**
```python
@router.websocket("/clusters/ws")
async def ws_clusters(websocket: WebSocket):
    await websocket.accept()
    params = await websocket.receive_json()

    for chunk in query_clusters_in_batches(params['zoom'], params['bounds']):
        await websocket.send_json({"type": "clusters", "data": chunk})

    await websocket.send_json({"type": "done"})
    await websocket.close()
```

**Pros:**
- Bidirectional - client can send cancellation, filter updates
- Binary support (MessagePack, Protobuf)
- Persistent connection for multiple requests

**Cons:**
- Connection management complexity (reconnect, heartbeat)
- Harder to scale (sticky sessions or pub/sub needed)
- Not cacheable
- More infrastructure (WebSocket-aware load balancers)

---

## Comparison Matrix

| Criteria | REST (Current) | NDJSON Stream | SSE | WebSocket |
|----------|---------------|---------------|-----|-----------|
| Time to First Render | 3-8s | <500ms | <500ms | <500ms |
| Implementation Complexity | Low | Medium | Medium | High |
| Infrastructure Changes | None | None | None | Load balancer config |
| Browser/CDN Caching | Easy | Not applicable | Not applicable | None |
| Server-side Caching (Redis) | Easy | Easy | Easy | Easy |
| React Query Caching | Native | Requires assembly | Requires assembly | Manual |
| Bidirectional | No | No | No | Yes |
| Browser Support | Universal | Universal | Universal | Universal |
| Proxy Compatibility | Universal | Good | Moderate | Varies |
| Horizontal Scaling | Easy | Easy | Easy | Requires pub/sub |
| Debugging | Easy | Moderate | Moderate | Harder |

---

## Server-Side Caching with Redis

Streaming and caching are orthogonal concerns. Cache at the **data layer**, stream at the **transport layer**.

### Cache Strategy

```
┌──────────┐         ┌───────┐         ┌──────────┐
│ Frontend │ ─────── │ Redis │ ─────── │ Backend  │
└──────────┘         └───────┘         └──────────┘
      │                  │                   │
      │  GET /stream     │                   │
      │ ───────────────► │                   │
      │                  │ cache hit?        │
      │                  │ ──────────────►   │
      │                  │   YES: stream     │
      │ ◄─── chunks ──── │   from Redis      │
      │                  │                   │
      │                  │   NO: compute,    │
      │                  │   cache, stream   │
      │ ◄─── chunks ──── │ ◄──── data ────── │
```

### Cache Key Design

```
clusters:{source_id}:{zoom}:{bounds_hash}
timelapse:{source_id}:{step_size}:{bounds_hash}
```

### Invalidation Triggers

| Event | Action |
|-------|--------|
| Data source created | No action (cache empty) |
| Data source modified | Clear `clusters:{source_id}:*` and `timelapse:{source_id}:*` |
| Data source deleted | Clear `clusters:{source_id}:*` and `timelapse:{source_id}:*` |
| Tiles regenerated | Optionally pre-warm cache |

### Pre-warming Strategy

When tiles are generated for a data source, pre-compute and cache common queries:

```python
async def on_tiles_generated(source_id: int):
    # Pre-warm cache for common zoom levels and full bounds
    for zoom in [4, 6, 8, 10]:
        clusters = compute_clusters(source_id, zoom, full_bounds)
        await redis.set(f"clusters:{source_id}:{zoom}:full", clusters, ex=86400)

    # Pre-warm timelapse snapshots
    snapshots = compute_timelapse(source_id, "week", full_bounds)
    await redis.set(f"timelapse:{source_id}:week:full", snapshots, ex=86400)
```

### Benefits

- **First request**: Compute + cache + stream (slower, but only once)
- **Subsequent requests**: Stream directly from Redis (fast)
- **Cache warm**: Pre-compute on data load for instant responses
- **Memory efficient**: Redis handles storage, backend stays stateless

---

## Timelapse-Specific Considerations

### Current Approach
```
[Play pressed] → Fetch ALL 280 snapshots (50MB) → [Wait 10-20s] → Start playback
```

### Streaming Approach
```
[Play pressed] → Stream snapshot 1 → Render → Stream snapshot 2 → Render → ...
                 ↑ playback starts immediately, buffers ahead
```

**Benefits:**
- Playback can start after first snapshot (~200ms)
- Buffer 5-10 snapshots ahead while playing
- Pause/seek could request specific snapshots on-demand

**Challenges:**
- Need buffering logic (don't starve playback)
- Seek-to-position requires random access (REST fallback?)
- Network hiccups visible during playback

---

## Open Questions for Discussion

### Architecture

1. **Hybrid approach?** REST for small responses (<1MB), streaming for large?
   - How do we determine the threshold?
   - Can we negotiate based on `Accept` header?

2. **Redis cache granularity?**
   - Cache full computed result and stream from it?
   - Cache individual chunks for partial retrieval?
   - What TTL makes sense? (1hr, 24hr, until invalidation?)

3. **Error recovery mid-stream?**
   - Resume from last chunk received?
   - Client tracks progress, retries with offset?
   - Or just retry from start (simpler, cached = fast)?

### Performance

4. **Chunk size optimization?**
   - Smaller chunks = faster first render, more overhead
   - Larger chunks = better throughput, slower first render
   - Should it be adaptive based on network speed?

5. **Compression impact?**
   - gzip/brotli work on chunks but less efficient than full response
   - Is the tradeoff worth it?

6. **Memory on backend?**
   - Streaming allows backend to process in batches
   - But need to hold DB cursor open longer
   - Connection pool implications?

### UX

7. **Loading indicators for progressive rendering?**
   - Show "Loading 45%..." based on chunks received?
   - Or just show data appearing on map?

8. **Timelapse buffering UX?**
   - Show buffer progress bar?
   - Auto-pause if buffer empties?

### Infrastructure

9. **Load balancer / CDN compatibility?**
   - Do current infra components support chunked/SSE/WS?
   - Timeout configurations for long-lived connections?

10. **Monitoring and observability?**
    - How to track streaming request latency?
    - What metrics matter (time to first chunk, total transfer time)?

---

## Recommendation

**For initial implementation, consider NDJSON streaming:**

1. Lowest infrastructure impact (standard HTTP)
2. Solves the core problem (time to first render)
3. Can be added alongside existing REST endpoints
4. Easy to A/B test against current approach

**Start with:**
- `/api/clusters` - existing REST (cached, small responses)
- `/api/clusters/stream` - new NDJSON endpoint (large responses)
- Frontend detects response size or uses `Prefer: streaming` header

**Defer WebSockets until:**
- Need bidirectional communication (live updates, collaborative)
- Have infrastructure to support it properly

---

## Next Steps

1. [ ] Gather feedback from architecture review
2. [ ] Prototype NDJSON streaming for clusters endpoint
3. [ ] Benchmark: REST vs streaming at 100k, 500k, 1M points
4. [ ] Test on throttled network conditions
5. [ ] Define chunk size based on benchmarks
6. [ ] Evaluate caching strategies

---

*Document created for architecture review. Feedback welcome.*
