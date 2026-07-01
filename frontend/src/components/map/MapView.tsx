import { useRef, useEffect, useState, useCallback, useMemo, type PointerEvent as ReactPointerEvent } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useFilterStore } from '../../store/filters';
import { useThemeStore } from '../../store/theme';
import { useLoadingStore } from '../../store/loading';
import { useMapEvents, useHeatmapData, useMapClusters, fetchEventsByBounds, useOverlayEvents } from '../../api/client';
import { useDataSources } from '../../api/sources';
import type { DrugEvent } from '../../types';
import { ClusterEventsPanel } from './ClusterEventsPanel';
import { ENTITY_COLORS } from '../ui/EventsTable';
import { debugLog } from '../../utils/debugLog';
import { API_BASE } from '../../config';

interface MapViewProps {
    mode: 'map' | 'heatmap';
}

function MapLegend() {
    const [open, setOpen] = useState(true);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
    const dragging = useRef<{ offsetX: number; offsetY: number } | null>(null);
    const legendRef = useRef<HTMLDivElement>(null);
    const entityTypes = useFilterStore((s) => s.entityTypes);

    // Show only active entity types (all if no filter applied)
    const visibleEntries = entityTypes.length > 0 && entityTypes.length < 4
        ? Object.entries(ENTITY_COLORS).filter(([type]) => entityTypes.includes(type))
        : Object.entries(ENTITY_COLORS);

    const onPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
        if (!legendRef.current) return;
        const rect = legendRef.current.getBoundingClientRect();
        const parentRect = legendRef.current.offsetParent?.getBoundingClientRect() ?? rect;
        dragging.current = {
            offsetX: e.clientX - (rect.left - parentRect.left),
            offsetY: e.clientY - (rect.top - parentRect.top),
        };
        legendRef.current.setPointerCapture(e.pointerId);
    }, []);

    const onPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
        if (!dragging.current || !legendRef.current) return;
        const parentRect = legendRef.current.offsetParent?.getBoundingClientRect();
        if (!parentRect) return;
        setPos({
            left: e.clientX - dragging.current.offsetX,
            top: e.clientY - dragging.current.offsetY,
        });
    }, []);

    const onPointerUp = useCallback(() => {
        dragging.current = null;
    }, []);

    if (!open) {
        return (
            <button
                onClick={() => setOpen(true)}
                className="absolute bottom-8 right-3 z-10 bg-slate-900/95 backdrop-blur-md text-white rounded-xl shadow-xl border border-slate-600/50 flex items-center gap-2 cursor-pointer hover:bg-slate-800 transition-all duration-200"
                style={{ padding: '8px 14px' }}
            >
                <span className="flex gap-1.5">
                    {visibleEntries.map(([, color]) => (
                        <span key={color} className="rounded-full" style={{ backgroundColor: color, width: '8px', height: '8px' }} />
                    ))}
                </span>
                <span className="text-xs font-medium text-slate-400">Legend</span>
            </button>
        );
    }

    const posStyle = pos
        ? { left: pos.left, top: pos.top, bottom: 'auto' as const, right: 'auto' as const }
        : {};

    return (
        <div
            ref={legendRef}
            className={`absolute z-10 bg-slate-900/95 backdrop-blur-md text-white rounded-2xl shadow-2xl border border-slate-600/50 ${pos ? '' : 'bottom-8 right-3'}`}
            style={{ padding: '14px 18px', ...posStyle }}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
        >
            <div
                className="flex items-center justify-between gap-6 cursor-grab active:cursor-grabbing select-none"
                style={{ marginBottom: '12px' }}
                onPointerDown={onPointerDown}
            >
                <h4 className="text-xs font-bold text-slate-300 uppercase tracking-widest">Entity Types</h4>
                <button
                    onClick={() => setOpen(false)}
                    className="text-slate-500 hover:text-white transition-colors"
                    onPointerDown={(e) => e.stopPropagation()}
                >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                    </svg>
                </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {visibleEntries.map(([type, color]) => (
                    <div key={type} className="flex items-center" style={{ gap: '10px' }}>
                        <span className="rounded-full flex-shrink-0" style={{ backgroundColor: color, width: '10px', height: '10px' }} />
                        <span className="text-sm capitalize font-medium whitespace-nowrap">{type}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

export function MapView({ mode }: MapViewProps) {
    const mapContainer = useRef<HTMLDivElement>(null);
    const map = useRef<maplibregl.Map | null>(null);
    const popupRef = useRef<maplibregl.Popup | null>(null);
    const [mapLoaded, setMapLoaded] = useState(false);
    const [clusterEvents, setClusterEvents] = useState<DrugEvent[] | null>(null);
    const [clusterLoading, setClusterLoading] = useState(false);
    const [zoom, setZoom] = useState(4);
    const setBounds = useFilterStore((state) => state.setBounds);
    const bounds = useFilterStore((state) => state.bounds);
    const { theme } = useThemeStore();

    // Filter state
    const entityTypes = useFilterStore((s) => s.entityTypes);
    const eventTypes = useFilterStore((s) => s.eventTypes);
    const drugNames = useFilterStore((s) => s.drugNames);
    const dateFrom = useFilterStore((s) => s.dateFrom);
    const dateTo = useFilterStore((s) => s.dateTo);
    const timelapseEndDate = useFilterStore((s) => s.timelapseEndDate);
    const timelapseDate = useFilterStore((s) => s.timelapseDate);
    const timelapseSnapshots = useFilterStore((s) => s.timelapseSnapshots);
    const timelapseDates = useFilterStore((s) => s.timelapseDates);
    const timelapsePlaying = useFilterStore((s) => s.timelapsePlaying);

    // Get data sources to check status and enabled state
    const { data: dataSources } = useDataSources();

    // Find enabled sources and determine rendering strategy
    // Hybrid approach: use tiles from dominant source + overlay small sources as GeoJSON
    const { enabledSources, enabledSourceIds, canUseTiles, tileSourceId, overlaySourceIds } = useMemo(() => {
        if (!dataSources || dataSources.length === 0) {
            return { enabledSources: [], enabledSourceIds: [], canUseTiles: false, tileSourceId: null, overlaySourceIds: [] };
        }

        const enabled = dataSources.filter(s => s.enabled);
        const enabledIds = enabled.map(s => s.id);

        // Single source: use tiles if ready
        if (enabled.length === 1 && enabled[0].status === 'ready' && enabled[0].tiles_ready) {
            return {
                enabledSources: enabled,
                enabledSourceIds: enabledIds,
                canUseTiles: true,
                tileSourceId: enabled[0].id,
                overlaySourceIds: []
            };
        }

        // Multiple sources: use tiles from the largest source, overlay small sources as GeoJSON
        // This avoids expensive server-side clustering of 994k+ events
        if (enabled.length > 1) {
            // Sort by event_count descending
            const sorted = [...enabled].sort((a, b) => (b.event_count || 0) - (a.event_count || 0));
            const largest = sorted[0];

            // If largest source has tiles and is significantly bigger, use hybrid mode
            // "Significantly bigger" = largest has >90% of total events or others have <10k events each
            const totalEvents = sorted.reduce((sum, s) => sum + (s.event_count || 0), 0);
            const largestRatio = (largest.event_count || 0) / totalEvents;
            const othersSmall = sorted.slice(1).every(s => (s.event_count || 0) < 10000);

            if (largest.status === 'ready' && largest.tiles_ready && (largestRatio > 0.9 || othersSmall)) {
                debugLog.dataSources.info('Using hybrid tile+overlay mode', {
                    tileSource: largest.id,
                    tileEvents: largest.event_count,
                    overlayIds: sorted.slice(1).map(s => s.id),
                });
                return {
                    enabledSources: enabled,
                    enabledSourceIds: enabledIds,
                    canUseTiles: true,
                    tileSourceId: largest.id,
                    overlaySourceIds: sorted.slice(1).map(s => s.id)
                };
            }
        }

        return {
            enabledSources: enabled,
            enabledSourceIds: enabledIds,
            canUseTiles: false,
            tileSourceId: null,
            overlaySourceIds: []
        };
    }, [dataSources]);

    // Detect if any content filters are active (entity type, drug, date, etc.)
    // Note: disabled sources are NOT a filter - tiles are per-source, so we use the enabled source's tiles
    const hasContentFilters = useMemo(() => {
        const hasActiveFilters = (
            (entityTypes.length > 0 && entityTypes.length < 4) ||
            (eventTypes.length > 0 && eventTypes.length < 4) ||
            drugNames.length > 0 ||
            dateFrom !== null ||
            dateTo !== null ||
            timelapseEndDate !== null
        );
        debugLog.dataSources.info('hasContentFilters check', {
            hasActiveFilters,
            canUseTiles,
            enabledCount: enabledSources.length,
            tileSourceId,
        });
        return hasActiveFilters;
    }, [entityTypes, eventTypes, drugNames, dateFrom, dateTo, timelapseEndDate, canUseTiles, enabledSources, tileSourceId]);

    // Determine rendering mode: tiles vs server clustering vs GeoJSON
    // Use tiles when: source has tiles ready, no content filters
    // Hybrid mode: tiles + small overlay sources rendered as GeoJSON
    const useTiles = canUseTiles && !hasContentFilters && tileSourceId !== null;
    const dataSourceId = tileSourceId ?? 0;  // 0 = no valid source yet
    const hasOverlaySources = overlaySourceIds.length > 0;

    // Use server clusters ONLY when we can't use tiles AND filters are active
    // With hybrid mode, multi-source no longer triggers server clustering
    const useServerClustering = !useTiles && hasContentFilters;

    // Fetch server-side clusters when needed (but not during timelapse playback with pre-loaded snapshots)
    const hasPreloadedSnapshots = timelapseSnapshots !== null && timelapseDates.length > 0;
    const { data: clusterData, isLoading: clustersLoading } = useMapClusters(
        zoom,
        bounds,
        { enabled: useServerClustering && mapLoaded && !hasPreloadedSnapshots && enabledSourceIds.length > 0 }
    );

    // Fetch overlay events (small sources to render on top of tiles)
    const { data: overlayEvents, isLoading: overlayLoading } = useOverlayEvents(
        overlaySourceIds,
        { enabled: useTiles && hasOverlaySources && !hasContentFilters }
    );

    // Only fetch events if there are enabled sources (no point fetching if nothing to show)
    const hasEnabledSources = enabledSourceIds.length > 0;

    // Use GeoJSON only for single source without tiles (avoid for multi-source)
    const { data: eventsData, isLoading: eventsLoading } = useMapEvents({
        enabled: !useTiles && !useServerClustering && hasEnabledSources
    });
    const { data: heatmapData, isLoading: heatmapLoading } = useHeatmapData({ enabled: mode === 'heatmap' });

    // Pre-compute the max aggregated heatmap weight from the full dataset
    const heatmapMaxWeight = useMemo(() => {
        if (!eventsData?.events) return 1;
        const grid = new Map<string, number>();
        for (const e of eventsData.events) {
            const key = `${Math.round(e.latitude * 100) / 100},${Math.round(e.longitude * 100) / 100}`;
            grid.set(key, (grid.get(key) || 0) + (e.quantity || 1));
        }
        let max = 1;
        for (const w of grid.values()) {
            if (w > max) max = w;
        }
        return max;
    }, [eventsData]);

    // Initialize map
    useEffect(() => {
        if (!mapContainer.current || map.current) return;

        map.current = new maplibregl.Map({
            container: mapContainer.current,
            style: {
                version: 8,
                glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
                sources: {
                    'carto-dark': {
                        type: 'raster',
                        tiles: [
                            'https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
                            'https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
                            'https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
                        ],
                        tileSize: 256,
                        attribution: '© OpenStreetMap contributors, © CARTO',
                    },
                    'carto-light': {
                        type: 'raster',
                        tiles: [
                            'https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
                            'https://b.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
                            'https://c.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
                        ],
                        tileSize: 256,
                        attribution: '© OpenStreetMap contributors, © CARTO',
                    },
                },
                layers: [
                    {
                        id: 'carto-dark-layer',
                        type: 'raster',
                        source: 'carto-dark',
                        minzoom: 0,
                        maxzoom: 22,
                    },
                    {
                        id: 'carto-light-layer',
                        type: 'raster',
                        source: 'carto-light',
                        minzoom: 0,
                        maxzoom: 22,
                        layout: { visibility: 'none' },
                    },
                ],
            },
            center: [-98.5, 39.8],
            zoom: 4,
        });

        map.current.addControl(new maplibregl.NavigationControl(), 'top-left');

        map.current.on('load', () => {
            setMapLoaded(true);

            // Set initial bounds on map load (so timelapse can fetch snapshots immediately)
            const b = map.current!.getBounds();
            setBounds([b.getSouthWest().lat, b.getSouthWest().lng, b.getNorthEast().lat, b.getNorthEast().lng]);
            setZoom(map.current!.getZoom());

            // === VECTOR TILE SOURCE (for unfiltered view) ===
            // Use placeholder URL - the tile source swap effect will set the correct URL
            map.current!.addSource('events-tiles', {
                type: 'vector',
                tiles: [`${API_BASE}/api/tiles/0/{z}/{x}/{y}.pbf`],  // Placeholder, updated by effect
                minzoom: 0,
                maxzoom: 14,
            });

            // Tile-based cluster layer - show features with point_count >= 2
            map.current!.addLayer({
                id: 'tile-clusters',
                type: 'circle',
                source: 'events-tiles',
                'source-layer': 'events',
                filter: ['>=', ['coalesce', ['get', 'point_count'], 0], 2],
                paint: {
                    'circle-color': [
                        'match', ['get', 'entity_type'],
                        'manufacturer', '#3B82F6',
                        'distributor', '#F59E0B',
                        'pharmacy', '#10B981',
                        'hospital', '#EF4444',
                        '#3B82F6'  // default blue for clusters
                    ],
                    'circle-radius': [
                        'interpolate', ['linear'], ['coalesce', ['get', 'point_count'], 1],
                        2, 12,
                        10, 16,
                        50, 22,
                        100, 28,
                        500, 36,
                        1000, 44
                    ],
                    'circle-stroke-width': 2,
                    'circle-stroke-color': '#fff',
                    'circle-opacity': 0.85,
                },
                layout: { visibility: 'none' },
            });

            // Tile-based cluster count
            map.current!.addLayer({
                id: 'tile-cluster-count',
                type: 'symbol',
                source: 'events-tiles',
                'source-layer': 'events',
                filter: ['>=', ['coalesce', ['get', 'point_count'], 0], 2],
                layout: {
                    'text-field': ['coalesce', ['get', 'point_count_abbreviated'], ''],
                    'text-size': 11,
                    'text-allow-overlap': true,
                    visibility: 'none',
                },
                paint: { 'text-color': '#ffffff' },
            });

            // Tile-based unclustered points - features without point_count or count < 2
            map.current!.addLayer({
                id: 'tile-unclustered',
                type: 'circle',
                source: 'events-tiles',
                'source-layer': 'events',
                filter: ['<', ['coalesce', ['get', 'point_count'], 0], 2],
                paint: {
                    'circle-color': [
                        'match', ['get', 'entity_type'],
                        'manufacturer', '#3B82F6',
                        'distributor', '#F59E0B',
                        'pharmacy', '#10B981',
                        'hospital', '#EF4444',
                        '#6366F1'
                    ],
                    'circle-radius': 8,
                    'circle-stroke-width': 2,
                    'circle-stroke-color': '#fff',
                },
                layout: { visibility: 'none' },
            });

            // === GEOJSON SOURCE (for filtered view / API clusters) ===
            map.current!.addSource('events-api', {
                type: 'geojson',
                data: { type: 'FeatureCollection', features: [] },
                cluster: true,
                clusterMaxZoom: 14,
                clusterRadius: 50,
                clusterProperties: {
                    manufacturer_count: ['+', ['case', ['==', ['get', 'entity_type'], 'manufacturer'], 1, 0]],
                    distributor_count: ['+', ['case', ['==', ['get', 'entity_type'], 'distributor'], 1, 0]],
                    pharmacy_count: ['+', ['case', ['==', ['get', 'entity_type'], 'pharmacy'], 1, 0]],
                    hospital_count: ['+', ['case', ['==', ['get', 'entity_type'], 'hospital'], 1, 0]],
                },
            });

            // API cluster circles
            map.current!.addLayer({
                id: 'api-clusters',
                type: 'circle',
                source: 'events-api',
                filter: ['has', 'point_count'],
                paint: {
                    'circle-color': [
                        'case',
                        ['all',
                            ['>=', ['get', 'manufacturer_count'], ['get', 'distributor_count']],
                            ['>=', ['get', 'manufacturer_count'], ['get', 'pharmacy_count']],
                            ['>=', ['get', 'manufacturer_count'], ['get', 'hospital_count']],
                        ],
                        '#3B82F6',
                        ['all',
                            ['>=', ['get', 'distributor_count'], ['get', 'pharmacy_count']],
                            ['>=', ['get', 'distributor_count'], ['get', 'hospital_count']],
                        ],
                        '#F59E0B',
                        ['>=', ['get', 'pharmacy_count'], ['get', 'hospital_count']],
                        '#10B981',
                        '#EF4444',
                    ],
                    'circle-radius': ['step', ['get', 'point_count'], 15, 10, 20, 50, 25, 100, 30],
                    'circle-stroke-width': 2,
                    'circle-stroke-color': '#fff',
                    'circle-opacity': 0.85,
                },
            });

            // API cluster count labels
            map.current!.addLayer({
                id: 'api-cluster-count',
                type: 'symbol',
                source: 'events-api',
                filter: ['has', 'point_count'],
                layout: {
                    'text-field': ['get', 'point_count_abbreviated'],
                    'text-size': 12,
                },
                paint: { 'text-color': '#ffffff' },
            });

            // API unclustered points
            map.current!.addLayer({
                id: 'api-unclustered',
                type: 'circle',
                source: 'events-api',
                filter: ['!', ['has', 'point_count']],
                paint: {
                    'circle-color': ['get', 'color'],
                    'circle-radius': 8,
                    'circle-stroke-width': 2,
                    'circle-stroke-color': '#fff',
                },
            });

            // === SERVER CLUSTER SOURCE (for filtered views with accurate counts) ===
            map.current!.addSource('server-clusters', {
                type: 'geojson',
                data: { type: 'FeatureCollection', features: [] },
            });

            map.current!.addLayer({
                id: 'server-clusters',
                type: 'circle',
                source: 'server-clusters',
                filter: ['>', ['get', 'count'], 1],
                paint: {
                    'circle-color': [
                        'case',
                        ['all',
                            ['>=', ['get', 'manufacturer_count'], ['get', 'distributor_count']],
                            ['>=', ['get', 'manufacturer_count'], ['get', 'pharmacy_count']],
                            ['>=', ['get', 'manufacturer_count'], ['get', 'hospital_count']],
                        ],
                        '#3B82F6',
                        ['all',
                            ['>=', ['get', 'distributor_count'], ['get', 'pharmacy_count']],
                            ['>=', ['get', 'distributor_count'], ['get', 'hospital_count']],
                        ],
                        '#F59E0B',
                        ['>=', ['get', 'pharmacy_count'], ['get', 'hospital_count']],
                        '#10B981',
                        '#EF4444',
                    ],
                    'circle-radius': ['step', ['get', 'count'], 15, 10, 20, 50, 25, 100, 30],
                    'circle-stroke-width': 2,
                    'circle-stroke-color': '#fff',
                    'circle-opacity': 0.85,
                },
                layout: { visibility: 'none' },
            });

            map.current!.addLayer({
                id: 'server-cluster-count',
                type: 'symbol',
                source: 'server-clusters',
                filter: ['>', ['get', 'count'], 1],
                layout: {
                    'text-field': ['to-string', ['get', 'count']],
                    'text-size': 12,
                    visibility: 'none',
                },
                paint: { 'text-color': '#ffffff' },
            });

            map.current!.addLayer({
                id: 'server-points',
                type: 'circle',
                source: 'server-clusters',
                filter: ['==', ['get', 'count'], 1],
                paint: {
                    'circle-color': [
                        'match', ['get', 'entity_type'],
                        'manufacturer', '#3B82F6',
                        'distributor', '#F59E0B',
                        'pharmacy', '#10B981',
                        'hospital', '#EF4444',
                        '#6366F1'
                    ],
                    'circle-radius': 8,
                    'circle-stroke-width': 2,
                    'circle-stroke-color': '#fff',
                },
                layout: { visibility: 'none' },
            });

            // === HEATMAP SOURCE ===
            map.current!.addSource('heatmap', {
                type: 'geojson',
                data: { type: 'FeatureCollection', features: [] },
            });

            map.current!.addLayer({
                id: 'heatmap-layer',
                type: 'heatmap',
                source: 'heatmap',
                paint: {
                    'heatmap-weight': ['get', 'weight'],
                    'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 1, 9, 3],
                    'heatmap-color': [
                        'interpolate', ['linear'], ['heatmap-density'],
                        0, 'rgba(0, 0, 255, 0)',
                        0.1, 'rgb(65, 105, 225)',
                        0.3, 'rgb(0, 255, 255)',
                        0.5, 'rgb(0, 255, 0)',
                        0.7, 'rgb(255, 255, 0)',
                        1, 'rgb(255, 0, 0)',
                    ],
                    'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 2, 9, 20],
                    'heatmap-opacity': 0.8,
                },
                layout: { visibility: 'none' },
            });

            // === OVERLAY EVENTS SOURCE (small sources on top of tiles) ===
            map.current!.addSource('overlay-events', {
                type: 'geojson',
                data: { type: 'FeatureCollection', features: [] },
            });

            map.current!.addLayer({
                id: 'overlay-events',
                type: 'circle',
                source: 'overlay-events',
                paint: {
                    'circle-color': [
                        'match', ['get', 'entity_type'],
                        'manufacturer', '#3B82F6',
                        'distributor', '#F59E0B',
                        'pharmacy', '#10B981',
                        'hospital', '#EF4444',
                        '#6366F1'
                    ],
                    'circle-radius': 10,
                    'circle-stroke-width': 3,
                    'circle-stroke-color': '#fff',
                },
                layout: { visibility: 'none' },
            });
        });

        // Click handlers
        map.current.on('click', 'api-unclustered', (e) => handlePointClick(e));
        map.current.on('click', 'server-points', (e) => handlePointClick(e));

        // Tile click handler - works for both clusters and unclustered points
        const handleTileClick = async (e: maplibregl.MapMouseEvent) => {
            // Query both tile layers
            const features = map.current!.queryRenderedFeatures(e.point, {
                layers: ['tile-clusters', 'tile-unclustered']
            });

            // Debug: log what we find
            console.log('Tile click at', e.lngLat, 'found', features.length, 'features');
            if (features.length) {
                const props = features[0].properties;
                console.log('Feature props:', JSON.stringify(props), 'layer:', features[0].layer?.id);
                console.log('point_count:', props?.point_count, 'clustered:', props?.clustered);
            }

            if (!features.length) return;

            // Use click coordinates, not feature geometry (tile coords can be offset)
            const coords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
            const currentZoom = map.current!.getZoom();
            const pointCount = features[0].properties?.point_count ?? 1;
            const isClustered = features[0].properties?.clustered === true || pointCount > 1;

            console.log('pointCount:', pointCount, 'isClustered:', isClustered);

            // For single unclustered points, show popup
            if (pointCount <= 1 && !isClustered) {
                handlePointClick({ ...e, features } as any);
                return;
            }

            // For clusters, fetch events and show panel
            // Use larger search radius - tile clusters can be offset from actual event locations
            // At zoom 4: delta=2, at zoom 8: delta=0.125, at zoom 12: delta=0.008
            const delta = 32 / Math.pow(2, currentZoom);
            const bounds: [number, number, number, number] = [
                coords[1] - delta,
                coords[0] - delta,
                coords[1] + delta,
                coords[0] + delta,
            ];

            console.log('Fetching events for bounds:', bounds, 'coords:', coords);

            // Show loading indicator for larger clusters
            if (pointCount > 100) {
                setClusterLoading(true);
            }

            try {
                // Fetch up to the cluster's point_count (or 5000 max for safety)
                const limit = Math.min(pointCount + 100, 5000);
                const events = await fetchEventsByBounds(bounds, limit);
                console.log('Fetched', events.length, 'events (limit:', limit, ')');
                if (events.length > 0) {
                    setClusterEvents(events);
                } else {
                    console.log('No events returned for bounds');
                }
            } catch (err) {
                console.error('Failed to fetch cluster events:', err);
            } finally {
                setClusterLoading(false);
            }
        };

        map.current.on('click', 'tile-clusters', handleTileClick);
        map.current.on('click', 'tile-unclustered', handleTileClick);

        map.current.on('click', 'api-clusters', async (e) => {
            const features = map.current!.queryRenderedFeatures(e.point, { layers: ['api-clusters'] });
            if (!features.length) return;
            const clusterId = features[0].properties?.cluster_id;
            const pointCount = features[0].properties?.point_count ?? 100;
            const source = map.current!.getSource('events-api') as maplibregl.GeoJSONSource;

            try {
                const leaves = await source.getClusterLeaves(clusterId, pointCount, 0);
                const events: DrugEvent[] = leaves.map((f) => mapFeatureToEvent(f.properties as Record<string, any>));
                setClusterEvents(events);
            } catch {
                // cluster may no longer exist
            }
        });

        // Server cluster click - fetch events when paused, show popup during playback
        map.current.on('click', 'server-clusters', async (e) => {
            const features = map.current!.queryRenderedFeatures(e.point, { layers: ['server-clusters'] });
            if (!features.length) return;
            const props = features[0].properties;
            const coords: [number, number] = [e.lngLat.lng, e.lngLat.lat];

            // Get current timelapse state from store
            const { timelapsePlaying, timelapseEndDate } = useFilterStore.getState();

            // If timelapse is paused, fetch events and show in panel (like tile clusters)
            if (!timelapsePlaying && timelapseEndDate) {
                const currentZoom = map.current!.getZoom();
                const pointCount = props.count ?? 100;

                // Calculate bounds based on zoom (same logic as handleTileClick)
                const delta = 32 / Math.pow(2, currentZoom);
                const bounds: [number, number, number, number] = [
                    coords[1] - delta,
                    coords[0] - delta,
                    coords[1] + delta,
                    coords[0] + delta,
                ];

                if (pointCount > 100) {
                    setClusterLoading(true);
                }

                try {
                    const limit = Math.min(pointCount + 100, 5000);
                    const events = await fetchEventsByBounds(bounds, limit, timelapseEndDate);
                    if (events.length > 0) {
                        setClusterEvents(events);
                    }
                } catch (err) {
                    console.error('Failed to fetch cluster events:', err);
                } finally {
                    setClusterLoading(false);
                }
                return;
            }

            // During playback, just show quick popup with counts
            popupRef.current?.remove();
            popupRef.current = new maplibregl.Popup({ closeOnClick: true })
                .setLngLat(coords)
                .setHTML(`
                    <div style="padding: 8px; min-width: 180px;">
                        <h3 style="margin: 0 0 8px; font-weight: 600; color: #1e293b;">Cluster (${props.count} events)</h3>
                        <div style="font-size: 12px; color: #64748b;">
                            <div style="margin-bottom: 4px; color: #3B82F6;"><strong>Manufacturers:</strong> ${props.manufacturer_count}</div>
                            <div style="margin-bottom: 4px; color: #F59E0B;"><strong>Distributors:</strong> ${props.distributor_count}</div>
                            <div style="margin-bottom: 4px; color: #10B981;"><strong>Pharmacies:</strong> ${props.pharmacy_count}</div>
                            <div style="color: #EF4444;"><strong>Hospitals:</strong> ${props.hospital_count}</div>
                        </div>
                    </div>
                `)
                .addTo(map.current!);
        });

        // Cursor changes
        const pointerLayers = ['api-clusters', 'api-unclustered', 'tile-clusters', 'tile-unclustered', 'server-clusters', 'server-points', 'overlay-events'];
        pointerLayers.forEach(layer => {
            map.current!.on('mouseenter', layer, () => { map.current!.getCanvas().style.cursor = 'pointer'; });
            map.current!.on('mouseleave', layer, () => { map.current!.getCanvas().style.cursor = ''; });
        });

        // Click handler for overlay events
        map.current.on('click', 'overlay-events', (e) => handlePointClick(e));

        // Track zoom and bounds
        map.current.on('zoomend', () => {
            if (map.current) setZoom(map.current.getZoom());
        });

        map.current.on('moveend', () => {
            if (!map.current) return;
            const b = map.current.getBounds();
            setBounds([b.getSouthWest().lat, b.getSouthWest().lng, b.getNorthEast().lat, b.getNorthEast().lng]);
            setZoom(map.current.getZoom());
        });

        return () => {
            map.current?.remove();
            map.current = null;
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [setBounds]);  // dataSourceId intentionally excluded - tile source updated by separate effect

    // Helper: handle point click
    const handlePointClick = useCallback((e: maplibregl.MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] }) => {
        if (!e.features?.[0]) return;
        const props = e.features[0].properties;
        const coords = (e.features[0].geometry as GeoJSON.Point).coordinates.slice() as [number, number];

        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ closeOnClick: true })
            .setLngLat(coords)
            .setHTML(`
                <div style="padding: 8px; min-width: 200px;">
                    <h3 style="margin: 0 0 8px; font-weight: 600; color: #1e293b;">${props.drug_name || 'Event'}</h3>
                    <div style="font-size: 12px; color: #64748b;">
                        <div style="margin-bottom: 4px;"><strong>Type:</strong> <span style="color: ${ENTITY_COLORS[props.entity_type] || '#666'}; text-transform: capitalize;">${props.entity_type}</span></div>
                        <div style="margin-bottom: 4px;"><strong>Date:</strong> ${props.event_date ? new Date(props.event_date).toLocaleDateString() : 'N/A'}</div>
                        ${props.quantity ? `<div><strong>Quantity:</strong> ${Number(props.quantity).toLocaleString()}</div>` : ''}
                    </div>
                </div>
            `)
            .addTo(map.current!);
    }, []);

    // Helper: map feature properties to DrugEvent
    const mapFeatureToEvent = (p: Record<string, any>): DrugEvent => ({
        id: p.id,
        ndc_code: p.ndc_code || '',
        drug_name: p.drug_name || '',
        manufacturer: p.manufacturer || '',
        batch_lot: p.batch_lot ?? null,
        event_type: p.event_type || '',
        entity_name: p.entity_name || '',
        entity_type: p.entity_type || '',
        latitude: p.latitude || p.lat || 0,
        longitude: p.longitude || p.lng || 0,
        city: p.city ?? null,
        state: p.state ?? null,
        event_date: p.event_date || '',
        quantity: p.quantity ?? null,
        data_source_id: p.data_source_id ?? null,
    });

    // Update layer visibility based on mode and filters
    useEffect(() => {
        if (!map.current || !mapLoaded) return;

        // Guard: check if layers exist (style might still be loading)
        if (!map.current.getLayer('tile-clusters')) return;

        // When timelapse is playing with pre-loaded snapshots, use server-clusters layer
        const useTimelapseSnapshots = hasPreloadedSnapshots && timelapsePlaying;

        debugLog.mapView.info('Layer visibility check', {
            hasPreloadedSnapshots,
            timelapsePlaying,
            useTimelapseSnapshots,
            useTiles,
            useServerClustering,
            hasOverlaySources,
            mode,
        });

        const showTiles = useTiles && mode === 'map' && !useTimelapseSnapshots;
        const showApi = !useTiles && !useServerClustering && !useTimelapseSnapshots && mode === 'map';
        const showServerClusters = (useServerClustering || useTimelapseSnapshots) && mode === 'map';
        const showHeatmap = mode === 'heatmap';
        const showOverlay = showTiles && hasOverlaySources && mode === 'map';

        // Hide text labels during timelapse playback for smoother rendering
        const showLabels = !timelapsePlaying;

        // Tile layers
        map.current.setLayoutProperty('tile-clusters', 'visibility', showTiles ? 'visible' : 'none');
        map.current.setLayoutProperty('tile-cluster-count', 'visibility', (showTiles && showLabels) ? 'visible' : 'none');
        map.current.setLayoutProperty('tile-unclustered', 'visibility', showTiles ? 'visible' : 'none');

        // API GeoJSON layers (fallback when no tiles)
        map.current.setLayoutProperty('api-clusters', 'visibility', showApi ? 'visible' : 'none');
        map.current.setLayoutProperty('api-cluster-count', 'visibility', (showApi && showLabels) ? 'visible' : 'none');
        map.current.setLayoutProperty('api-unclustered', 'visibility', showApi ? 'visible' : 'none');

        // Server cluster layers (filtered views + timelapse)
        map.current.setLayoutProperty('server-clusters', 'visibility', showServerClusters ? 'visible' : 'none');
        map.current.setLayoutProperty('server-cluster-count', 'visibility', (showServerClusters && showLabels) ? 'visible' : 'none');
        map.current.setLayoutProperty('server-points', 'visibility', showServerClusters ? 'visible' : 'none');

        // Overlay events (small sources on top of tiles)
        map.current.setLayoutProperty('overlay-events', 'visibility', showOverlay ? 'visible' : 'none');

        // Heatmap
        map.current.setLayoutProperty('heatmap-layer', 'visibility', showHeatmap ? 'visible' : 'none');
    }, [mode, mapLoaded, useTiles, useServerClustering, hasPreloadedSnapshots, timelapsePlaying, hasOverlaySources]);

    // Update tile source URL when dataSourceId changes (or for timelapse)
    useEffect(() => {
        if (!map.current || !mapLoaded) return;
        if (dataSourceId === 0) return;  // No valid source yet

        const source = map.current.getSource('events-tiles') as maplibregl.VectorTileSource;
        if (!source) return;

        // Build tile URL based on timelapse state
        const tileUrl = timelapseDate
            ? `${API_BASE}/api/tiles/${dataSourceId}/timelapse/${timelapseDate}/{z}/{x}/{y}.pbf`
            : `${API_BASE}/api/tiles/${dataSourceId}/{z}/{x}/{y}.pbf`;

        // Update the source tiles
        // Note: MapLibre doesn't have a direct setTiles method on the source,
        // so we need to remove and re-add the source
        const currentStyle = map.current.getStyle();
        if (currentStyle?.sources?.['events-tiles']) {
            const sourceSpec = currentStyle.sources['events-tiles'] as maplibregl.VectorSourceSpecification;
            if (sourceSpec.tiles?.[0] !== tileUrl) {
                // Store current layer states
                const layers = ['tile-clusters', 'tile-cluster-count', 'tile-unclustered'];
                const visibility: Record<string, string> = {};
                layers.forEach(l => {
                    visibility[l] = map.current!.getLayoutProperty(l, 'visibility') ?? 'none';
                });

                // Remove layers temporarily
                layers.forEach(l => map.current!.removeLayer(l));
                map.current!.removeSource('events-tiles');

                // Re-add source with new URL
                map.current!.addSource('events-tiles', {
                    type: 'vector',
                    tiles: [tileUrl],
                    minzoom: 0,
                    maxzoom: 14,
                });

                // Re-add layers with same visibility and full styling
                map.current!.addLayer({
                    id: 'tile-clusters',
                    type: 'circle',
                    source: 'events-tiles',
                    'source-layer': 'events',
                    filter: ['>=', ['coalesce', ['get', 'point_count'], 0], 2],
                    paint: {
                        'circle-color': [
                            'match', ['get', 'entity_type'],
                            'manufacturer', '#3B82F6',
                            'distributor', '#F59E0B',
                            'pharmacy', '#10B981',
                            'hospital', '#EF4444',
                            '#3B82F6'
                        ],
                        'circle-radius': [
                            'interpolate', ['linear'], ['coalesce', ['get', 'point_count'], 1],
                            2, 12, 10, 16, 50, 22, 100, 28, 500, 36, 1000, 44
                        ],
                        'circle-stroke-width': 2,
                        'circle-stroke-color': '#fff',
                        'circle-opacity': 0.85,
                    },
                    layout: { visibility: visibility['tile-clusters'] as 'visible' | 'none' },
                });

                map.current!.addLayer({
                    id: 'tile-cluster-count',
                    type: 'symbol',
                    source: 'events-tiles',
                    'source-layer': 'events',
                    filter: ['>=', ['coalesce', ['get', 'point_count'], 0], 2],
                    layout: {
                        'text-field': ['coalesce', ['get', 'point_count_abbreviated'], ''],
                        'text-size': 11,
                        'text-allow-overlap': true,
                        visibility: visibility['tile-cluster-count'] as 'visible' | 'none',
                    },
                    paint: { 'text-color': '#ffffff' },
                });

                map.current!.addLayer({
                    id: 'tile-unclustered',
                    type: 'circle',
                    source: 'events-tiles',
                    'source-layer': 'events',
                    filter: ['<', ['coalesce', ['get', 'point_count'], 0], 2],
                    paint: {
                        'circle-color': [
                            'match', ['get', 'entity_type'],
                            'manufacturer', '#3B82F6',
                            'distributor', '#F59E0B',
                            'pharmacy', '#10B981',
                            'hospital', '#EF4444',
                            '#6366F1'
                        ],
                        'circle-radius': 8,
                        'circle-stroke-width': 2,
                        'circle-stroke-color': '#fff',
                    },
                    layout: { visibility: visibility['tile-unclustered'] as 'visible' | 'none' },
                });
            }
        }
    }, [mapLoaded, timelapseDate, dataSourceId]);

    // Update API GeoJSON source (fallback mode)
    useEffect(() => {
        if (!map.current || !mapLoaded || useTiles || hasContentFilters) return;
        if (!eventsData?.events) return;

        const source = map.current.getSource('events-api') as maplibregl.GeoJSONSource;
        if (!source) return;

        // Filter events by enabled sources (client-side filtering for instant toggle)
        let events = eventsData.events.filter(e =>
            e.data_source_id === null || enabledSourceIds.includes(e.data_source_id)
        );

        if (timelapseEndDate != null) {
            events = events.filter((e) => new Date(e.event_date).getTime() <= timelapseEndDate);
        }

        const features: GeoJSON.Feature[] = events.map((event) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [event.longitude, event.latitude] },
            properties: { ...event, color: ENTITY_COLORS[event.entity_type] || '#6366F1' },
        }));

        source.setData({ type: 'FeatureCollection', features });
    }, [mapLoaded, eventsData, timelapseEndDate, useTiles, hasContentFilters, enabledSourceIds]);

    // Update overlay events (small sources rendered on top of tiles in hybrid mode)
    useEffect(() => {
        if (!map.current || !mapLoaded) return;
        if (!useTiles || !hasOverlaySources) return;

        const source = map.current.getSource('overlay-events') as maplibregl.GeoJSONSource;
        if (!source) return;

        if (!overlayEvents || overlayEvents.length === 0) {
            source.setData({ type: 'FeatureCollection', features: [] });
            return;
        }

        debugLog.mapView.info('Updating overlay events', { count: overlayEvents.length });

        const features: GeoJSON.Feature[] = overlayEvents.map((event) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [event.longitude, event.latitude] },
            properties: { ...event, color: ENTITY_COLORS[event.entity_type] || '#6366F1' },
        }));

        source.setData({ type: 'FeatureCollection', features });
    }, [mapLoaded, overlayEvents, useTiles, hasOverlaySources]);

    // Update server clusters source (filtered mode + timelapse playback + multi-source)
    useEffect(() => {
        const useTimelapseSnapshots = hasPreloadedSnapshots && timelapsePlaying;

        debugLog.mapView.info('Server clusters effect', {
            hasPreloadedSnapshots,
            timelapsePlaying,
            useTimelapseSnapshots,
            hasContentFilters,
            useServerClustering,
            timelapseEndDate,
            snapshotDatesCount: timelapseDates.length,
        });

        // Update when: content filters active, timelapse snapshots, OR multiple sources enabled
        if (!map.current || !mapLoaded || (!hasContentFilters && !useTimelapseSnapshots && !useServerClustering)) {
            debugLog.mapView.info('Skipping server clusters update - conditions not met');
            return;
        }

        const source = map.current.getSource('server-clusters') as maplibregl.GeoJSONSource;
        if (!source) return;

        // Determine which data to use: pre-loaded snapshots or live clusterData
        let clustersToRender: any[] = [];

        if (hasPreloadedSnapshots && timelapseEndDate !== null) {
            // Find the snapshot for the current timelapse date
            // Convert timelapseEndDate (Unix ms) to YYYY-MM-DD
            const dateStr = new Date(timelapseEndDate).toISOString().split('T')[0];

            // Find the closest snapshot date that's <= current date
            let snapshotDate = timelapseDates[0];
            for (const d of timelapseDates) {
                if (d <= dateStr) {
                    snapshotDate = d;
                } else {
                    break;
                }
            }

            const snapshot = timelapseSnapshots[snapshotDate];
            if (snapshot) {
                clustersToRender = snapshot.clusters || [];
                debugLog.mapView.info('Using snapshot', { date: snapshotDate, clusters: clustersToRender.length });
            } else {
                debugLog.mapView.warn('No snapshot found', { snapshotDate, availableDates: timelapseDates.slice(0, 5) });
            }
        } else if (clusterData) {
            debugLog.mapView.info('Using live clusterData', { clusters: clusterData.clusters?.length ?? 0 });
            clustersToRender = clusterData.clusters || [];
        }

        if (clustersToRender.length === 0 && !clusterData?.points?.length) {
            source.setData({ type: 'FeatureCollection', features: [] });
            return;
        }

        const features: GeoJSON.Feature[] = [];

        // Add clusters
        for (const c of clustersToRender) {
            features.push({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [c.lng, c.lat] },
                properties: {
                    count: c.count,
                    manufacturer_count: c.manufacturer_count,
                    distributor_count: c.distributor_count,
                    pharmacy_count: c.pharmacy_count,
                    hospital_count: c.hospital_count,
                },
            });
        }

        // Add individual points (only from live data, not snapshots)
        if (!hasPreloadedSnapshots && clusterData?.points) {
            for (const p of clusterData.points) {
                features.push({
                    type: 'Feature',
                    geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
                    properties: {
                        count: 1,
                        id: p.id,
                        entity_type: p.entity_type,
                        event_date: p.event_date,
                        quantity: p.qty,
                        drug_name: p.drug_name,
                    },
                });
            }
        }

        debugLog.mapView.info('Setting server-clusters data', { features: features.length });
        source.setData({ type: 'FeatureCollection', features });
    }, [mapLoaded, clusterData, hasContentFilters, useServerClustering, hasPreloadedSnapshots, timelapseSnapshots, timelapseDates, timelapseEndDate, timelapsePlaying]);

    // Update heatmap data
    useEffect(() => {
        if (!map.current || !mapLoaded) return;

        const source = map.current.getSource('heatmap') as maplibregl.GeoJSONSource;
        if (!source) return;

        if (timelapseEndDate != null && eventsData?.events) {
            // Filter by enabled sources first, then by timelapse date
            const filtered = eventsData.events
                .filter(e => e.data_source_id === null || enabledSourceIds.includes(e.data_source_id))
                .filter(e => new Date(e.event_date).getTime() <= timelapseEndDate);
            const grid = new Map<string, { lat: number; lng: number; weight: number }>();
            for (const e of filtered) {
                const lat = Math.round(e.latitude * 100) / 100;
                const lng = Math.round(e.longitude * 100) / 100;
                const key = `${lat},${lng}`;
                const cell = grid.get(key);
                if (cell) {
                    cell.weight += (e.quantity || 1);
                } else {
                    grid.set(key, { lat, lng, weight: e.quantity || 1 });
                }
            }
            const features: GeoJSON.Feature[] = Array.from(grid.values()).map((p) => ({
                type: 'Feature' as const,
                geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] },
                properties: { weight: p.weight / heatmapMaxWeight },
            }));
            source.setData({ type: 'FeatureCollection', features });
            return;
        }

        if (!heatmapData) return;
        const maxWeight = Math.max(...heatmapData.map((p: any) => p.weight), 1);
        const features: GeoJSON.Feature[] = heatmapData.map((point: any) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [point.lng, point.lat] },
            properties: { weight: point.weight / maxWeight },
        }));

        source.setData({ type: 'FeatureCollection', features });
    }, [mapLoaded, heatmapData, eventsData, timelapseEndDate, heatmapMaxWeight, enabledSourceIds]);

    // Toggle basemap based on theme
    useEffect(() => {
        if (!map.current || !mapLoaded) return;
        const isDark = theme === 'dark';
        map.current.setLayoutProperty('carto-dark-layer', 'visibility', isDark ? 'visible' : 'none');
        map.current.setLayoutProperty('carto-light-layer', 'visibility', isDark ? 'none' : 'visible');
    }, [theme, mapLoaded]);

    // Only show loading when actually fetching data (not when no sources enabled)
    const isLoading = (eventsLoading || heatmapLoading || clustersLoading || overlayLoading) && hasEnabledSources;
    const eventsProgress = useLoadingStore((s) => s.eventsProgress);

    return (
        <div className="relative w-full h-full">
            <div ref={mapContainer} className="w-full h-full" />

            {/* Loading indicator - only when map is initializing or actively fetching data */}
            {!mapLoaded && (
                <div className="absolute top-4 left-16 z-10 bg-blue-500/90 text-white px-4 py-2 rounded-2xl text-sm font-medium flex items-center gap-2 shadow-lg">
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    Initializing map...
                </div>
            )}

            {mapLoaded && isLoading && (
                <div className="absolute top-4 left-16 z-10 bg-blue-500/90 text-white px-4 py-2 rounded-2xl text-sm font-medium flex items-center gap-2 shadow-lg min-w-[180px]">
                    {eventsProgress !== null ? (
                        <>
                            <div className="w-4 h-4 relative">
                                <svg className="w-4 h-4 -rotate-90" viewBox="0 0 16 16">
                                    <circle cx="8" cy="8" r="6" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="2" />
                                    <circle cx="8" cy="8" r="6" fill="none" stroke="white" strokeWidth="2"
                                        strokeDasharray={`${eventsProgress * 0.377} 100`} strokeLinecap="round" />
                                </svg>
                            </div>
                            <span>Loading events... {eventsProgress}%</span>
                        </>
                    ) : (
                        <>
                            <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                            <span>{useServerClustering ? 'Loading clusters...' : 'Loading events...'}</span>
                        </>
                    )}
                </div>
            )}

            {/* Message when no sources are enabled */}
            {mapLoaded && !hasEnabledSources && dataSources && dataSources.length > 0 && (
                <div className="absolute top-4 left-16 z-10 bg-slate-700/90 text-slate-300 px-4 py-2 rounded-2xl text-sm font-medium shadow-lg">
                    No data sources enabled
                </div>
            )}

            {/* Mode & zoom indicator */}
            {mapLoaded && (
                <div className="absolute top-4 right-4 z-10 bg-slate-800/80 text-xs text-slate-300 px-3 py-1.5 rounded-lg flex gap-3">
                    <span>{useTiles ? 'Vector Tiles' : useServerClustering ? 'Server Clusters' : 'GeoJSON'}</span>
                    <span className="text-slate-500">|</span>
                    <span>z{zoom.toFixed(1)}</span>
                </div>
            )}

            <MapLegend />

            {/* Loading indicator for large cluster clicks */}
            {clusterLoading && (
                <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
                    <div className="bg-slate-900/90 backdrop-blur-sm text-white px-6 py-4 rounded-2xl shadow-2xl border border-slate-600/50 flex items-center gap-3">
                        <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                        <span className="font-medium">Loading cluster data...</span>
                    </div>
                </div>
            )}

            {clusterEvents && (
                <ClusterEventsPanel
                    events={clusterEvents}
                    onClose={() => setClusterEvents(null)}
                />
            )}
        </div>
    );
}
