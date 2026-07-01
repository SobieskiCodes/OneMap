import { useState } from 'react';
import { X } from 'lucide-react';
import type { DrugEvent } from '../../types';
import { EventsTable } from '../ui/EventsTable';

interface ClusterEventsPanelProps {
    events: DrugEvent[];
    onClose: () => void;
}

export function ClusterEventsPanel({ events, onClose }: ClusterEventsPanelProps) {
    const [filteredCount, setFilteredCount] = useState(events.length);

    return (
        <div className="absolute bottom-0 left-0 right-0 z-20 flex justify-center pointer-events-none" style={{ padding: '0 16px 16px' }}>
            <div
                className="pointer-events-auto w-full max-w-[1400px] rounded-2xl bg-slate-800/95 backdrop-blur-md border border-slate-700/50 shadow-2xl flex flex-col animate-slide-up"
                style={{ maxHeight: '50vh' }}
            >
                {/* Header */}
                <div className="flex items-center justify-between border-b border-slate-700/30 shrink-0" style={{ padding: '14px 24px' }}>
                    <div className="flex items-center gap-3">
                        <h3 className="text-sm font-semibold text-white">Cluster Events</h3>
                        <span className="text-xs text-slate-500 bg-slate-700/40 rounded-lg" style={{ padding: '3px 10px' }}>
                            {filteredCount.toLocaleString()}
                        </span>
                    </div>
                    <button
                        onClick={onClose}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700/50 transition-all"
                        title="Close panel"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                {/* Table */}
                <div className="overflow-auto custom-scrollbar flex-1 min-h-0">
                    <EventsTable
                        events={events}
                        stickyHeader
                        emptyMessage="No events in this cluster"
                        pageSize={25}
                        onFilteredCountChange={setFilteredCount}
                    />
                </div>
            </div>
        </div>
    );
}
