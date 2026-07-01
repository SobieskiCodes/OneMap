import { useQuery } from '@tanstack/react-query';
import type { DrugEvent, EventsResponse, FilterState } from '../types';
import { useFilterStore } from '../store/filters';
import { useLoadingStore } from '../store/loading';
import { API_BASE } from '../config';

// Fetch with progress tracking using streaming
async function fetchWithProgress(
    url: string,
    onProgress: (percent: number) => void
): Promise<string> {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const contentLength = response.headers.get('Content-Length');
    if (!contentLength || !response.body) {
        // No content-length header, can't track progress
        return response.text();
    }

    const total = parseInt(contentLength, 10);
    let loaded = 0;

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];

    while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        chunks.push(value);
        loaded += value.length;
        onProgress(Math.round((loaded / total) * 100));
    }

    // Combine chunks into single string
    const allChunks = new Uint8Array(loaded);
    let position = 0;
    for (const chunk of chunks) {
        allChunks.set(chunk, position);
        position += chunk.length;
    }

    return new TextDecoder().decode(allChunks);
}

function buildFilterParams(filters: FilterState): URLSearchParams {
    const params = new URLSearchParams();
    if (filters.entityTypes.length > 0 && filters.entityTypes.length < 4) {
        params.set('entity_type', filters.entityTypes.join(','));
    }
    if (filters.eventTypes.length > 0 && filters.eventTypes.length < 4) {
        params.set('event_type', filters.eventTypes.join(','));
    }
    if (filters.drugNames.length > 0) {
        params.set('drug_name', filters.drugNames.join(','));
    }
    if (filters.dateFrom) {
        params.set('date_from', filters.dateFrom);
    }
    if (filters.dateTo) {
        params.set('date_to', filters.dateTo);
    }
    if (filters.bounds) {
        params.set('bounds', filters.bounds.join(','));
    }
    return params;
}

async function fetchEventsPage(page: number, perPage: number, params: URLSearchParams): Promise<EventsResponse> {
    const p = new URLSearchParams(params);
    p.set('page', String(page));
    p.set('per_page', String(perPage));
    const res = await fetch(`${API_BASE}/api/events?${p}`);
    if (!res.ok) throw new Error('Failed to fetch events');
    return res.json();
}

// Fetch events with current filters (single page)
export function useEvents(page = 1, perPage = 500) {
    const filters = useFilterStore();

    return useQuery({
        queryKey: ['events', page, perPage, filters.entityTypes, filters.eventTypes, filters.drugNames, filters.dateFrom, filters.dateTo, filters.bounds],
        queryFn: async (): Promise<EventsResponse> => {
            return fetchEventsPage(page, perPage, buildFilterParams(filters));
        },
    });
}

// =============================================================================
// SHARED EVENTS CACHE - Single source of truth for all views
// =============================================================================
// Both Map and Table use this same query key, so switching views is instant.
// The query fetches ALL events (no bounds filter) - bounds filtering is done
// client-side for display purposes only.

// Shared query for ALL events - used by both map and table views
// Fetches ALL events once, then filtering happens client-side
// This ensures map/table share the same cache - no refetch when switching views
export function useSharedEvents(options: { enabled?: boolean } = {}) {
    const setEventsProgress = useLoadingStore((s) => s.setEventsProgress);
    const isEnabled = options.enabled !== false;

    const query = useQuery({
        // Simple queryKey - all views share the same cache entry
        queryKey: ['sharedEvents'],
        queryFn: async (): Promise<{ events: DrugEvent[]; total: number }> => {
            // Fetch ALL events - no filters, no source restrictions
            // Filtering happens client-side for instant response
            setEventsProgress(0);
            try {
                const text = await fetchWithProgress(
                    `${API_BASE}/api/events/bulk?include_disabled=true`,
                    (percent) => setEventsProgress(percent)
                );
                return JSON.parse(text);
            } finally {
                setEventsProgress(null);
            }
        },
        staleTime: 1000 * 60 * 10, // 10 minutes - data only changes on upload/delete
        // Use cached data when switching views - no background refetch
        refetchOnMount: false,
        refetchOnWindowFocus: false,
        enabled: isEnabled,
    });

    return query;
}

// Legacy hook - now uses shared cache (backwards compatible)
export function useAllEvents() {
    return useSharedEvents();
}

// Hook that filters shared events by enabled data sources (client-side filtering)
// This makes toggling sources instant - no network request needed
export function useFilteredBySourceEvents(enabledSourceIds: number[] | null) {
    const { data, ...rest } = useSharedEvents();

    // Filter events by enabled sources client-side (instant, no network)
    const filteredData = data ? {
        events: enabledSourceIds !== null
            ? data.events.filter(e =>
                e.data_source_id === null || enabledSourceIds.includes(e.data_source_id)
            )
            : data.events,
        total: data.total,
    } : undefined;

    return { data: filteredData, ...rest };
}

// Hook that returns shared events filtered by current bounds (for table view)
export function useBoundedEvents() {
    const bounds = useFilterStore((s) => s.bounds);
    const { data, ...rest } = useSharedEvents();

    // Filter events by bounds client-side (instant, no network)
    const filteredData = data ? {
        events: bounds ? data.events.filter(e =>
            e.latitude >= bounds[0] && e.latitude <= bounds[2] &&
            e.longitude >= bounds[1] && e.longitude <= bounds[3]
        ) : data.events,
        total: data.total,
    } : undefined;

    return { data: filteredData, ...rest };
}

// Fetch heatmap data
export function useHeatmapData(options: { enabled?: boolean } = {}) {
    const filters = useFilterStore();

    return useQuery({
        queryKey: ['heatmap', filters.entityTypes, filters.eventTypes, filters.drugNames, filters.dateFrom, filters.dateTo],
        queryFn: async () => {
            const params = new URLSearchParams();

            if (filters.entityTypes.length > 0 && filters.entityTypes.length < 4) {
                params.set('entity_type', filters.entityTypes.join(','));
            }
            if (filters.eventTypes.length > 0 && filters.eventTypes.length < 4) {
                params.set('event_type', filters.eventTypes.join(','));
            }
            if (filters.drugNames.length > 0) {
                params.set('drug_name', filters.drugNames.join(','));
            }
            if (filters.dateFrom) {
                params.set('date_from', filters.dateFrom);
            }
            if (filters.dateTo) {
                params.set('date_to', filters.dateTo);
            }

            const res = await fetch(`${API_BASE}/api/events/heatmap?${params}`);
            if (!res.ok) throw new Error('Failed to fetch heatmap data');
            return res.json();
        },
        enabled: options.enabled !== false,
    });
}

// Fetch event stats
export function useEventStats() {
    const filters = useFilterStore();

    return useQuery({
        queryKey: ['stats', filters.entityTypes, filters.eventTypes, filters.drugNames, filters.dateFrom, filters.dateTo],
        queryFn: async () => {
            const params = new URLSearchParams();

            if (filters.entityTypes.length > 0 && filters.entityTypes.length < 4) {
                params.set('entity_type', filters.entityTypes.join(','));
            }
            if (filters.eventTypes.length > 0 && filters.eventTypes.length < 4) {
                params.set('event_type', filters.eventTypes.join(','));
            }
            if (filters.dateFrom) {
                params.set('date_from', filters.dateFrom);
            }
            if (filters.dateTo) {
                params.set('date_to', filters.dateTo);
            }

            const res = await fetch(`${API_BASE}/api/events/stats?${params}`);
            if (!res.ok) throw new Error('Failed to fetch stats');
            return res.json();
        },
    });
}

// Fetch reference data for dropdowns
export function useDrugs() {
    return useQuery({
        queryKey: ['drugs'],
        queryFn: async (): Promise<string[]> => {
            const res = await fetch(`${API_BASE}/api/ref/drugs`);
            if (!res.ok) throw new Error('Failed to fetch drugs');
            return res.json();
        },
        staleTime: 1000 * 60 * 30, // 30 minutes
    });
}

export function useDateRange() {
    return useQuery({
        queryKey: ['dateRange'],
        queryFn: async () => {
            const res = await fetch(`${API_BASE}/api/events/date-range`);
            if (!res.ok) throw new Error('Failed to fetch date range');
            return res.json();
        },
        staleTime: 1000 * 60 * 30,
    });
}

// Check tile status for a data source
export function useTileStatus(dataSourceId: number) {
    return useQuery({
        queryKey: ['tileStatus', dataSourceId],
        queryFn: async () => {
            const res = await fetch(`${API_BASE}/api/tiles/${dataSourceId}/status`);
            if (!res.ok) return { tiles_ready: false, timelapse_ready: false };
            return res.json();
        },
        staleTime: 1000 * 60 * 5, // 5 minutes
    });
}

// Get tile metadata including available timelapse dates
interface TileMetadata {
    data_source_id: number;
    tiles_ready: boolean;
    metadata: Record<string, string>;
    timelapse_dates: string[];  // Array of "YYYY-MM-DD" strings
    timelapse_count: number;
}

export function useTileMetadata(dataSourceId: number) {
    return useQuery({
        queryKey: ['tileMetadata', dataSourceId],
        queryFn: async (): Promise<TileMetadata | null> => {
            const res = await fetch(`${API_BASE}/api/tiles/${dataSourceId}/metadata`);
            if (!res.ok) return null;
            return res.json();
        },
        staleTime: 1000 * 60 * 30, // 30 minutes
    });
}

// Server-side clustering for filtered views
interface Cluster {
    lat: number;
    lng: number;
    count: number;
    manufacturer_count: number;
    distributor_count: number;
    pharmacy_count: number;
    hospital_count: number;
}

interface ClusterPoint {
    id: number;
    lat: number;
    lng: number;
    entity_type: string;
    event_date: string;
    qty: number;
    drug_name?: string;
}

interface ClustersResponse {
    clusters: Cluster[];
    points: ClusterPoint[];
}

export function useMapClusters(
    zoom: number,
    bounds: [number, number, number, number] | null,
    options: { enabled?: boolean } = {}
) {
    const filters = useFilterStore();

    return useQuery({
        queryKey: ['clusters', zoom, bounds, filters.entityTypes, filters.eventTypes,
                   filters.drugNames, filters.dateFrom, filters.dateTo, filters.timelapseEndDate],
        queryFn: async (): Promise<ClustersResponse> => {
            if (!bounds) return { clusters: [], points: [] };

            const params = new URLSearchParams();
            params.set('zoom', String(Math.floor(zoom)));
            params.set('bounds', bounds.join(','));

            if (filters.entityTypes.length > 0 && filters.entityTypes.length < 4) {
                params.set('entity_type', filters.entityTypes.join(','));
            }
            if (filters.eventTypes.length > 0 && filters.eventTypes.length < 4) {
                params.set('event_type', filters.eventTypes.join(','));
            }
            if (filters.drugNames.length > 0) {
                params.set('drug_name', filters.drugNames.join(','));
            }
            if (filters.dateFrom) {
                params.set('date_from', filters.dateFrom);
            }
            if (filters.dateTo) {
                params.set('date_to', filters.dateTo);
            }
            // Handle timelapse date as date_to filter
            if (filters.timelapseEndDate) {
                const dateStr = new Date(filters.timelapseEndDate).toISOString().split('T')[0];
                params.set('date_to', dateStr);
            }

            const res = await fetch(`${API_BASE}/api/events/clusters?${params}`);
            if (!res.ok) throw new Error('Failed to fetch clusters');
            return res.json();
        },
        staleTime: 1000 * 30, // 30 seconds
        enabled: options.enabled !== false && bounds !== null,
    });
}

// Fetch events by bounding box (for cluster click)
export async function fetchEventsByBounds(
    bounds: [number, number, number, number],
    limit = 500,
    dateTo?: number // Unix ms - filter events up to this date
): Promise<DrugEvent[]> {
    const params = new URLSearchParams();
    params.set('bounds', bounds.join(','));
    params.set('per_page', String(limit));
    if (dateTo) {
        params.set('date_to', new Date(dateTo).toISOString().split('T')[0]);
    }
    const res = await fetch(`${API_BASE}/api/events?${params}`);
    if (!res.ok) throw new Error('Failed to fetch events');
    const data = await res.json();
    return data.events;
}

// Timelapse cluster snapshots - pre-computed for smooth playback
interface TimelapseSnapshot {
    clusters: Cluster[];
    total: number;
}

interface TimelapseResponse {
    snapshots: Record<string, TimelapseSnapshot>;
    dates: string[];
    total_snapshots: number;
}

export async function fetchTimelapseClusters(
    zoom: number,
    bounds: [number, number, number, number],
    stepSize: 'day' | 'week' | 'month' = 'week',
    filters?: {
        entityTypes?: string[];
        eventTypes?: string[];
        drugNames?: string[];
    }
): Promise<TimelapseResponse> {
    const params = new URLSearchParams();
    params.set('zoom', String(Math.floor(zoom)));
    params.set('bounds', bounds.join(','));
    params.set('step_size', stepSize);

    if (filters?.entityTypes && filters.entityTypes.length > 0 && filters.entityTypes.length < 4) {
        params.set('entity_type', filters.entityTypes.join(','));
    }
    if (filters?.eventTypes && filters.eventTypes.length > 0 && filters.eventTypes.length < 4) {
        params.set('event_type', filters.eventTypes.join(','));
    }
    if (filters?.drugNames && filters.drugNames.length > 0) {
        params.set('drug_name', filters.drugNames.join(','));
    }

    const res = await fetch(`${API_BASE}/api/events/clusters/timelapse?${params}`);
    if (!res.ok) throw new Error('Failed to fetch timelapse clusters');
    return res.json();
}

// Map events - now uses shared cache (TODO #7)
export function useMapEvents(options: { enabled?: boolean } = {}) {
    return useSharedEvents(options);
}

// Fetch events for overlay sources (small sources displayed on top of tiles)
export function useOverlayEvents(
    sourceIds: number[],
    options: { enabled?: boolean } = {}
) {
    return useQuery({
        queryKey: ['overlayEvents', sourceIds],
        queryFn: async (): Promise<DrugEvent[]> => {
            if (sourceIds.length === 0) return [];

            // Fetch events from each source in parallel (max 5000 per API limit)
            const promises = sourceIds.map(async (id) => {
                const res = await fetch(`${API_BASE}/api/events?data_source_id=${id}&per_page=5000`);
                if (!res.ok) throw new Error(`Failed to fetch events for source ${id}`);
                const data = await res.json();
                return data.events as DrugEvent[];
            });

            const results = await Promise.all(promises);
            return results.flat();
        },
        enabled: options.enabled !== false && sourceIds.length > 0,
        staleTime: 1000 * 60 * 5, // 5 minutes
    });
}
