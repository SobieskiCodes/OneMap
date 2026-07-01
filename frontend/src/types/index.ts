export interface DrugEvent {
    id: number;
    ndc_code: string;
    drug_name: string;
    manufacturer: string;
    batch_lot: string | null;
    event_type: 'manufactured' | 'shipped' | 'received' | 'dispensed';
    entity_name: string;
    entity_type: 'manufacturer' | 'distributor' | 'pharmacy' | 'hospital';
    latitude: number;
    longitude: number;
    city: string | null;
    state: string | null;
    event_date: string;
    quantity: number | null;
    data_source_id: number | null;
}

export type DataSourceStatus = 'pending' | 'generating' | 'ready' | 'error';

export interface DataSource {
    id: number;
    name: string;
    source_type: string;
    connection_str: string;
    enabled: boolean;
    created_at: string;
    event_count?: number;
    status: DataSourceStatus;
    status_message?: string | null;
    tiles_ready: boolean;
    timelapse_ready: boolean;
}

export interface FilterState {
    entityTypes: string[];
    eventTypes: string[];
    drugNames: string[];
    manufacturers: string[];
    dateFrom: string | null;
    dateTo: string | null;
    dataSourceIds: number[];
    bounds: [number, number, number, number] | null; // sw_lat, sw_lng, ne_lat, ne_lng
}

export interface EventsResponse {
    events: DrugEvent[];
    total: number;
    page: number;
    per_page: number;
}
