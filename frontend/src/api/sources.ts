import { useQuery, useMutation, useQueryClient, QueryClient } from '@tanstack/react-query';
import type { DataSource, DrugEvent } from '../types';
import { debugLog } from '../utils/debugLog';
import { API_BASE } from '../config';

// Helper to prefetch shared events (so table view is instant)
async function prefetchSharedEvents(queryClient: QueryClient) {
    debugLog.dataSources.info('Pre-fetching shared events for cache');
    await queryClient.prefetchQuery({
        queryKey: ['sharedEvents'],  // Simple key - matches useSharedEvents
        queryFn: async (): Promise<{ events: DrugEvent[]; total: number }> => {
            const res = await fetch(`${API_BASE}/api/events/bulk?include_disabled=true`);
            if (!res.ok) throw new Error('Failed to prefetch events');
            return res.json();
        },
        staleTime: 1000 * 60 * 10,  // 10 minutes - matches useSharedEvents
    });
}

// Helper to invalidate all data-related queries consistently
function invalidateDataQueries(queryClient: QueryClient) {
    queryClient.invalidateQueries({ queryKey: ['dataSources'] });
    queryClient.invalidateQueries({ queryKey: ['heatmap'] });
    queryClient.invalidateQueries({ queryKey: ['stats'] });
    queryClient.invalidateQueries({ queryKey: ['clusters'] });
    // MUST invalidate sharedEvents first, then prefetch fresh data
    queryClient.invalidateQueries({ queryKey: ['sharedEvents'] });
    prefetchSharedEvents(queryClient);
}

export interface SQLServerConnectionParams {
    name: string;
    server: string;
    database: string;
    table: string;
    port?: number;
    query?: string;

    // Auth type
    auth_type: 'sql' | 'azure_ad';

    // SQL Auth
    username?: string;
    password?: string;

    // Azure AD Service Principal
    tenant_id?: string;
    client_id?: string;
    client_secret?: string;
}

export interface SQLServerTestResult {
    success: boolean;
    message: string;
    columns: string[];
    row_count: number;
    missing_columns: string[];
    ready_to_import: boolean;
}

export function useDataSources() {
    return useQuery({
        queryKey: ['dataSources'],
        queryFn: async (): Promise<DataSource[]> => {
            const res = await fetch(`${API_BASE}/api/sources`);
            if (!res.ok) throw new Error('Failed to fetch data sources');
            return res.json();
        },
        staleTime: 1000 * 60 * 5, // 5 minutes - only refetch on mutation or manual invalidation
        refetchOnWindowFocus: false,
    });
}

export function useCreateDataSource() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (source: { name: string; source_type: string; connection_str: string }) => {
            const res = await fetch(`${API_BASE}/api/sources`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(source),
            });
            if (!res.ok) throw new Error('Failed to create data source');
            return res.json();
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['dataSources'] });
        },
    });
}

export function useToggleDataSource() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ id, enabled }: { id: number; enabled: boolean }) => {
            debugLog.dataSources.info('Toggle API call started', { id, enabled });
            const res = await fetch(`${API_BASE}/api/sources/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled }),
            });
            if (!res.ok) throw new Error('Failed to toggle data source');
            return res.json();
        },
        onSuccess: () => {
            debugLog.dataSources.info('Toggle API success - invalidating queries', {
                queries: ['dataSources', 'drugs', 'stats', 'clusters']
            });
            // Invalidate queries that depend on which sources are enabled
            queryClient.invalidateQueries({ queryKey: ['dataSources'] });
            queryClient.invalidateQueries({ queryKey: ['drugs'] });  // Drug list filters by enabled sources
            queryClient.invalidateQueries({ queryKey: ['stats'] });  // Stats filter by enabled sources
            queryClient.invalidateQueries({ queryKey: ['clusters'] }); // Server clusters filter by enabled sources
            // Note: sharedEvents NOT invalidated - client-side filtering is instant
            debugLog.dataSources.info('Query invalidation complete');
        },
    });
}

export function useDeleteDataSource() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (id: number) => {
            const res = await fetch(`${API_BASE}/api/sources/${id}`, {
                method: 'DELETE',
            });
            if (!res.ok) throw new Error('Failed to delete data source');
            return res.json();
        },
        onSuccess: () => invalidateDataQueries(queryClient),
    });
}

export function useUploadCSV() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ name, file }: { name: string; file: File }): Promise<DataSource> => {
            const formData = new FormData();
            formData.append('name', name);
            formData.append('file', file);

            const res = await fetch(`${API_BASE}/api/sources/upload/csv`, {
                method: 'POST',
                body: formData,
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({ detail: 'Upload failed' }));
                throw new Error(err.detail || 'Failed to upload CSV');
            }
            return res.json();
        },
        onSuccess: () => invalidateDataQueries(queryClient),
    });
}

export function useUploadSQLite() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ name, file }: { name: string; file: File }): Promise<DataSource> => {
            const formData = new FormData();
            formData.append('name', name);
            formData.append('file', file);

            const res = await fetch(`${API_BASE}/api/sources/upload/sqlite`, {
                method: 'POST',
                body: formData,
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({ detail: 'Upload failed' }));
                throw new Error(err.detail || 'Failed to upload SQLite database');
            }
            return res.json();
        },
        onSuccess: () => invalidateDataQueries(queryClient),
    });
}

export function useTestSQLServerConnection() {
    return useMutation({
        mutationFn: async (params: SQLServerConnectionParams): Promise<SQLServerTestResult> => {
            const res = await fetch(`${API_BASE}/api/sources/test/sqlserver`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(params),
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({ detail: 'Connection test failed' }));
                throw new Error(err.detail || 'Failed to test connection');
            }
            return res.json();
        },
    });
}

export function useConnectSQLServer() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async (params: SQLServerConnectionParams): Promise<DataSource> => {
            const res = await fetch(`${API_BASE}/api/sources/connect/sqlserver`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(params),
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({ detail: 'Connection failed' }));
                throw new Error(err.detail || 'Failed to connect to SQL Server');
            }
            return res.json();
        },
        onSuccess: () => invalidateDataQueries(queryClient),
    });
}

export function useRegenerateTiles() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ id, timelapse = true }: { id: number; timelapse?: boolean }) => {
            const params = new URLSearchParams();
            params.set('timelapse', String(timelapse));

            const res = await fetch(`${API_BASE}/api/sources/${id}/regenerate-tiles?${params}`, {
                method: 'POST',
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({ detail: 'Regeneration failed' }));
                throw new Error(err.detail || 'Failed to regenerate tiles');
            }
            return res.json();
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['dataSources'] });
            queryClient.invalidateQueries({ queryKey: ['tileMetadata'] });
        },
    });
}

// Generate fake data API hooks
export interface GenerateProfile {
    profile: string;
    target_events: number;
    start_date: string;
    end_date: string;
    description: string;
}

export function useGenerateProfiles() {
    return useQuery({
        queryKey: ['generateProfiles'],
        queryFn: async (): Promise<{ profiles: GenerateProfile[]; description: string }> => {
            const res = await fetch(`${API_BASE}/api/generate/profiles`);
            if (!res.ok) throw new Error('Failed to fetch generate profiles');
            return res.json();
        },
    });
}

export function useGenerateFakeData() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async ({ profile, name }: { profile: string; name?: string }): Promise<DataSource> => {
            const params = new URLSearchParams({ profile });
            if (name) params.append('name', name);

            const res = await fetch(`${API_BASE}/api/generate/fake-data?${params}`, {
                method: 'POST',
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({ detail: 'Generation failed' }));
                throw new Error(err.detail || 'Failed to generate fake data');
            }
            return res.json();
        },
        onSuccess: () => invalidateDataQueries(queryClient),
    });
}

export function useDeleteAllGenerated() {
    const queryClient = useQueryClient();

    return useMutation({
        mutationFn: async () => {
            const res = await fetch(`${API_BASE}/api/generate/fake-data/all`, {
                method: 'DELETE',
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({ detail: 'Delete failed' }));
                throw new Error(err.detail || 'Failed to delete generated data');
            }
            return res.json();
        },
        onSuccess: () => invalidateDataQueries(queryClient),
    });
}
