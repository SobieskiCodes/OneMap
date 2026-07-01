import { useState, useMemo } from 'react';
import { useAllEvents } from '../../api/client';
import { useDataSources } from '../../api/sources';
import { Search, Loader2 } from 'lucide-react';
import { EventsTable } from '../ui/EventsTable';

export function DataTable() {
    const [filteredCount, setFilteredCount] = useState<number | null>(null);
    const { data, isLoading, isFetching } = useAllEvents();
    const { data: dataSources } = useDataSources();

    // Get enabled source IDs for client-side filtering (instant toggle)
    const enabledSourceIds = useMemo(() => {
        if (!dataSources) return [];
        return dataSources.filter(s => s.enabled).map(s => s.id);
    }, [dataSources]);

    // Filter events by enabled sources (client-side for instant toggle)
    const filteredEvents = useMemo(() => {
        if (!data?.events) return [];
        return data.events.filter(e =>
            e.data_source_id === null || enabledSourceIds.includes(e.data_source_id)
        );
    }, [data?.events, enabledSourceIds]);

    const hasEnabledSources = enabledSourceIds.length > 0;
    const hasAnySources = dataSources && dataSources.length > 0;

    // Only show loading when we have enabled sources (otherwise nothing to load)
    if (isLoading && hasEnabledSources) {
        return (
            <div className="rounded-2xl bg-slate-800/50 backdrop-blur-sm border border-slate-700/30 overflow-hidden">
                <div style={{ padding: '20px 24px' }} className="border-b border-slate-700/30">
                    <div className="flex items-center gap-3">
                        <div className="h-5 w-32 bg-slate-700/50 rounded-lg animate-pulse" />
                        <Loader2 className="w-4 h-4 text-slate-500 animate-spin" />
                        <span className="text-xs text-slate-500">Loading events...</span>
                    </div>
                </div>
                <div className="p-6 space-y-3">
                    {[...Array(8)].map((_, i) => (
                        <div key={i} className="h-14 bg-slate-700/20 rounded-xl animate-pulse" style={{ animationDelay: `${i * 60}ms` }} />
                    ))}
                </div>
            </div>
        );
    }

    // No sources enabled - show helpful message
    if (hasAnySources && !hasEnabledSources) {
        return (
            <div className="rounded-2xl bg-slate-800/50 backdrop-blur-sm border border-slate-700/30 overflow-hidden">
                <div className="flex flex-col items-center justify-center py-20">
                    <div className="w-14 h-14 rounded-2xl bg-slate-700/30 flex items-center justify-center mb-4">
                        <Search className="w-6 h-6 text-slate-600" />
                    </div>
                    <p className="text-slate-400 font-medium">No data sources enabled</p>
                    <p className="text-sm text-slate-600 mt-1">Enable a data source to see events</p>
                </div>
            </div>
        );
    }

    if (!filteredEvents.length) {
        return (
            <div className="rounded-2xl bg-slate-800/50 backdrop-blur-sm border border-slate-700/30 overflow-hidden">
                <div className="flex flex-col items-center justify-center py-20">
                    <div className="w-14 h-14 rounded-2xl bg-slate-700/30 flex items-center justify-center mb-4">
                        <Search className="w-6 h-6 text-slate-600" />
                    </div>
                    <p className="text-slate-400 font-medium">No events match the current filters</p>
                    <p className="text-sm text-slate-600 mt-1">Try adjusting your filters to see results</p>
                </div>
            </div>
        );
    }

    const displayCount = filteredCount ?? filteredEvents.length;

    return (
        <div className="rounded-2xl bg-slate-800/50 backdrop-blur-sm border border-slate-700/30 overflow-hidden relative">
            {/* Background refetch indicator */}
            {isFetching && (
                <div className="absolute top-0 left-0 right-0 h-0.5 bg-blue-500/30 overflow-hidden z-20">
                    <div className="h-full w-1/3 bg-blue-500 animate-[slide_1s_ease-in-out_infinite]" />
                </div>
            )}

            {/* Header */}
            <div className="flex items-center justify-between border-b border-slate-700/30" style={{ padding: '16px 24px' }}>
                <div className="flex items-center gap-3">
                    <h3 className="text-sm font-semibold text-white">Recent Events</h3>
                    <span className="text-xs text-slate-500 bg-slate-700/40 rounded-lg" style={{ padding: '3px 10px' }}>
                        {displayCount.toLocaleString()}
                    </span>
                    {isFetching && (
                        <div className="flex items-center gap-1.5">
                            <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin" />
                            <span className="text-xs text-blue-400">Updating...</span>
                        </div>
                    )}
                </div>
            </div>

            {/* Table with built-in filtering, sorting, and pagination */}
            <div className="overflow-x-auto custom-scrollbar">
                <EventsTable
                    events={filteredEvents}
                    pageSize={25}
                    onFilteredCountChange={setFilteredCount}
                />
            </div>
        </div>
    );
}
