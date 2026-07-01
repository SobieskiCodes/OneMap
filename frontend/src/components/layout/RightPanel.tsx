import { useFilterStore } from '../../store/filters';
import { useDrugs, useDateRange, useEventStats } from '../../api/client';
import { useDataSources } from '../../api/sources';
import { useState } from 'react';
import {
    SlidersHorizontal, X, Building2, Clock, Pill, ChevronLeft,
    Search, Zap
} from 'lucide-react';

interface RightPanelProps {
    isOpen: boolean;
    onToggle: () => void;
}

const ENTITY_COLORS: Record<string, string> = {
    manufacturer: '#3B82F6',
    distributor: '#F59E0B',
    pharmacy: '#10B981',
    hospital: '#EF4444',
};

const EVENT_TYPE_COLORS: Record<string, string> = {
    manufactured: '#6366F1',
    shipped: '#F59E0B',
    received: '#10B981',
    dispensed: '#A855F7',
};

function ToggleSwitch({ checked, onChange }: { checked: boolean; onChange: () => void }) {
    return (
        <button
            onClick={(e) => { e.stopPropagation(); onChange(); }}
            className={`relative w-9 h-5 rounded-full transition-all duration-200 ${
                checked
                    ? 'bg-gradient-to-r from-blue-500 to-blue-600 shadow-lg shadow-blue-500/25'
                    : 'bg-slate-700'
            }`}
        >
            <span
                className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow-md transition-transform duration-200 ${
                    checked ? 'translate-x-4' : 'translate-x-0'
                }`}
            />
        </button>
    );
}

export function RightPanel({ isOpen, onToggle }: RightPanelProps) {
    const {
        entityTypes,
        toggleEntityType,
        eventTypes,
        toggleEventType,
        dateFrom,
        dateTo,
        setDateRange,
        drugNames,
        setDrugNames,
    } = useFilterStore();

    const { data: drugs } = useDrugs();
    const { data: dataSources } = useDataSources();
    const { data: dateRangeData } = useDateRange();
    const { data: stats } = useEventStats();

    const [selectedTimeRange, setSelectedTimeRange] = useState<string | null>(null);
    const [drugSearch, setDrugSearch] = useState('');

    // Check if any sources are enabled - used to show/hide data
    const hasEnabledSources = dataSources?.some(s => s.enabled) ?? false;

    // Apply preset time ranges (anchored to dataset max date, not wall clock)
    const applyTimeRange = (range: string) => {
        if (range === 'all') {
            setDateRange(null, null);
            setSelectedTimeRange('all');
            return;
        }

        const anchor = dateRangeData?.max_date
            ? new Date(dateRangeData.max_date).getTime()
            : Date.now();

        const DAY = 24 * 60 * 60 * 1000;
        const offsets: Record<string, number> = {
            'Last 24 hours': 1 * DAY,
            'Last 3 days': 3 * DAY,
            'Last 5 days': 5 * DAY,
            'Last 7 days': 7 * DAY,
            'Last 14 days': 14 * DAY,
            'Last 30 days': 30 * DAY,
        };

        const offset = offsets[range];
        if (!offset) return;

        setDateRange(
            new Date(anchor - offset).toISOString(),
            new Date(anchor).toISOString(),
        );
        setSelectedTimeRange(range);
    };

    if (!isOpen) {
        return (
            <button
                onClick={onToggle}
                className="absolute right-0 top-1/2 -translate-y-1/2 bg-slate-800 text-white px-2 py-4 rounded-l-xl shadow-lg shadow-slate-900/50 hover:bg-slate-700 transition-all duration-200 z-10"
            >
                <ChevronLeft className="w-4 h-4" />
            </button>
        );
    }

    const timeRanges = ['Last 24 hours', 'Last 3 days', 'Last 5 days', 'Last 7 days', 'Last 14 days', 'Last 30 days'];

    return (
        <aside className="w-80 bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 text-white flex flex-col h-full border-l border-slate-800/50">
            {/* Header */}
            <div className="px-5 py-5 border-b border-slate-800/50">
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3.5">
                        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center shadow-lg shadow-blue-500/25">
                            <SlidersHorizontal className="w-4.5 h-4.5 text-white" />
                        </div>
                        <div>
                            <span className="text-base font-semibold bg-gradient-to-r from-white to-slate-300 bg-clip-text text-transparent">
                                Filters
                            </span>
                            <div className="text-[10px] text-slate-500 font-medium tracking-wider">
                                {hasEnabledSources && stats
                                    ? `${stats.total_events.toLocaleString()} events · ${stats.unique_entities} locations`
                                    : '0 events · 0 locations'}
                            </div>
                        </div>
                    </div>
                    <button
                        onClick={onToggle}
                        className="text-slate-500 hover:text-white p-2 rounded-xl hover:bg-slate-800/50 transition-all duration-200"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
            </div>

            {/* Entity Type Filter */}
            <div className="px-5 py-4 border-b border-slate-800/50">
                <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3 flex items-center gap-2">
                    <Building2 className="w-3.5 h-3.5" />
                    Entity Types
                </h3>
                <div className="space-y-2">
                    {(['manufacturer', 'distributor', 'pharmacy', 'hospital'] as const).map((type) => (
                        <div
                            key={type}
                            className="flex items-center gap-3.5 cursor-pointer px-3.5 py-3.5 rounded-xl bg-slate-800/30 border border-slate-700/30 hover:bg-slate-800/60 hover:border-slate-700/50 transition-all duration-200 group"
                            onClick={() => toggleEntityType(type)}
                        >
                            <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{
                                    backgroundColor: ENTITY_COLORS[type],
                                    boxShadow: entityTypes.includes(type)
                                        ? `0 0 8px ${ENTITY_COLORS[type]}40`
                                        : 'none',
                                }}
                            />
                            <span className="text-sm capitalize flex-1 text-slate-300 group-hover:text-white transition-colors">
                                {type}
                            </span>
                            {stats?.entity_type_counts?.[type] != null && (
                                <span className="text-[11px] text-slate-600 tabular-nums mr-1">
                                    {stats.entity_type_counts[type]}
                                </span>
                            )}
                            <ToggleSwitch
                                checked={entityTypes.includes(type)}
                                onChange={() => toggleEntityType(type)}
                            />
                        </div>
                    ))}
                </div>
            </div>

            {/* Event Type Filter */}
            <div className="px-5 py-4 border-b border-slate-800/50">
                <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3 flex items-center gap-2">
                    <Zap className="w-3.5 h-3.5" />
                    Event Types
                </h3>
                <div className="space-y-2">
                    {(['manufactured', 'shipped', 'received', 'dispensed'] as const).map((type) => (
                        <div
                            key={type}
                            className="flex items-center gap-3.5 cursor-pointer px-3.5 py-3.5 rounded-xl bg-slate-800/30 border border-slate-700/30 hover:bg-slate-800/60 hover:border-slate-700/50 transition-all duration-200 group"
                            onClick={() => toggleEventType(type)}
                        >
                            <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{
                                    backgroundColor: EVENT_TYPE_COLORS[type],
                                    boxShadow: eventTypes.includes(type)
                                        ? `0 0 8px ${EVENT_TYPE_COLORS[type]}40`
                                        : 'none',
                                }}
                            />
                            <span className="text-sm capitalize flex-1 text-slate-300 group-hover:text-white transition-colors">
                                {type}
                            </span>
                            {stats?.event_type_counts?.[type] != null && (
                                <span className="text-[11px] text-slate-600 tabular-nums mr-1">
                                    {stats.event_type_counts[type].toLocaleString()}
                                </span>
                            )}
                            <ToggleSwitch
                                checked={eventTypes.includes(type)}
                                onChange={() => toggleEventType(type)}
                            />
                        </div>
                    ))}
                </div>
            </div>

            {/* Time Range */}
            <div className="px-5 py-4 border-b border-slate-800/50">
                <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider mb-3 flex items-center gap-2">
                    <Clock className="w-3.5 h-3.5" />
                    Time Range
                </h3>
                <div className="grid grid-cols-2 gap-2">
                    {timeRanges.map((label) => (
                        <button
                            key={label}
                            onClick={() => applyTimeRange(label)}
                            className={`px-3 py-2 text-xs rounded-xl transition-all duration-200 ${selectedTimeRange === label
                                ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-lg shadow-blue-500/25 border border-blue-500/50'
                                : 'bg-slate-800/50 border border-slate-700/50 text-slate-400 hover:border-slate-600/50 hover:text-slate-200'
                                }`}
                        >
                            {label}
                        </button>
                    ))}
                </div>
                <button
                    onClick={() => applyTimeRange('all')}
                    className={`w-full mt-2 px-3 py-2 text-xs rounded-xl transition-all duration-200 ${selectedTimeRange === 'all'
                        ? 'bg-gradient-to-r from-emerald-600 to-teal-500 text-white shadow-lg shadow-emerald-500/25 border border-emerald-500/50'
                        : 'bg-slate-800/50 border border-slate-700/50 text-slate-400 hover:border-slate-600/50 hover:text-slate-200'
                        }`}
                >
                    Show All Data
                </button>
                {dateRangeData && (
                    <div className="mt-3 text-xs text-slate-500">
                        Dataset: {new Date(dateRangeData.min_date).toLocaleDateString()} - {new Date(dateRangeData.max_date).toLocaleDateString()}
                    </div>
                )}
            </div>

            {/* Drug Filter — fills remaining space */}
            <div className="flex-1 min-h-0 flex flex-col border-t border-slate-800/50">
                {/* Fixed header + search */}
                <div className="px-5 pt-4 pb-3 space-y-3 shrink-0">
                    <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-2">
                            <Pill className="w-3.5 h-3.5" />
                            Drug Filter
                        </h3>
                        <div className="flex items-center gap-2">
                            {drugSearch && drugs && (
                                <button
                                    onClick={() => {
                                        const filtered = drugs.filter(d => d.toLowerCase().includes(drugSearch.toLowerCase()));
                                        setDrugNames(filtered);
                                    }}
                                    className="text-[11px] text-emerald-400 hover:text-emerald-300 transition-colors"
                                >
                                    Only these
                                </button>
                            )}
                            {drugNames.length === 0 && (
                                <button
                                    onClick={() => setDrugNames(['__NONE__'])}
                                    className="text-[11px] text-orange-400 hover:text-orange-300 transition-colors"
                                >
                                    None
                                </button>
                            )}
                            {drugNames.length > 0 && (
                                <button
                                    onClick={() => setDrugNames([])}
                                    className="text-[11px] text-blue-400 hover:text-blue-300 transition-colors"
                                >
                                    All
                                </button>
                            )}
                        </div>
                    </div>
                    <div className="flex items-center gap-2.5 px-3.5 py-2.5 bg-slate-800/50 border border-slate-700/50 rounded-xl focus-within:border-blue-500/50 focus-within:ring-1 focus-within:ring-blue-500/25 transition-all duration-200">
                        <Search className="w-4 h-4 text-slate-500 shrink-0" />
                        <input
                            type="text"
                            value={drugSearch}
                            onChange={(e) => setDrugSearch(e.target.value)}
                            placeholder="Search drugs..."
                            className="flex-1 min-w-0 text-sm bg-transparent text-slate-200 placeholder:text-slate-600 focus:outline-none"
                        />
                    </div>
                </div>

                {/* Scrollable drug list */}
                {drugs && drugs.length > 0 ? (
                    <div className="flex-1 overflow-y-auto custom-scrollbar px-5 pb-3 space-y-2">
                        {drugs
                            .filter((drug) => drug.toLowerCase().includes(drugSearch.toLowerCase()))
                            .map((drug) => {
                                // Empty drugNames = all drugs active (no filter)
                                const isActive = drugNames.length === 0 || drugNames.includes(drug);
                                const toggleDrug = () => {
                                    if (drugNames.length === 0) {
                                        // All shown — turn one off → show all except this one
                                        setDrugNames(drugs.filter((d) => d !== drug));
                                    } else if (drugNames.includes(drug)) {
                                        const remaining = drugNames.filter((d) => d !== drug);
                                        // If none left, clear filter (show all)
                                        setDrugNames(remaining);
                                    } else {
                                        const updated = [...drugNames, drug];
                                        // If all drugs re-selected, clear filter
                                        setDrugNames(updated.length >= drugs.length ? [] : updated);
                                    }
                                };
                                return (
                                    <div
                                        key={drug}
                                        className="flex items-center gap-3.5 cursor-pointer px-3.5 py-3.5 rounded-xl bg-slate-800/30 border border-slate-700/30 hover:bg-slate-800/60 hover:border-slate-700/50 transition-all duration-200 group"
                                        onClick={toggleDrug}
                                    >
                                        <span className="text-sm truncate flex-1 text-slate-300 group-hover:text-white transition-colors">
                                            {drug}
                                        </span>
                                        <ToggleSwitch
                                            checked={isActive}
                                            onChange={toggleDrug}
                                        />
                                    </div>
                                );
                            })}
                        {drugs.filter((drug) => drug.toLowerCase().includes(drugSearch.toLowerCase())).length === 0 && (
                            <div className="text-xs text-slate-600 text-center py-6">
                                No drugs matching "{drugSearch}"
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="px-5 py-6 text-xs text-slate-600 text-center">
                        {drugs ? 'No drugs found' : 'Loading drugs...'}
                    </div>
                )}
            </div>

            {/* Active Filters — sticky footer */}
            {(entityTypes.length < 4 || eventTypes.length < 4 || drugNames.length > 0 || dateFrom || dateTo) && (
                <div className="shrink-0 px-5 py-3.5 bg-gradient-to-r from-blue-600/10 to-purple-600/10 border-t border-slate-800/50">
                    <div className="flex flex-wrap gap-1.5">
                        {entityTypes.length < 4 && (
                            <span className="text-xs bg-blue-500/15 text-blue-300 px-2.5 py-1 rounded-lg border border-blue-500/20">
                                {entityTypes.length} entity types
                            </span>
                        )}
                        {eventTypes.length < 4 && (
                            <span className="text-xs bg-indigo-500/15 text-indigo-300 px-2.5 py-1 rounded-lg border border-indigo-500/20">
                                {eventTypes.length} event types
                            </span>
                        )}
                        {drugNames.length > 0 && (
                            <span className="text-xs bg-emerald-500/15 text-emerald-300 px-2.5 py-1 rounded-lg border border-emerald-500/20">
                                {drugNames.length} drugs
                            </span>
                        )}
                        {(dateFrom || dateTo) && (
                            <span className="text-xs bg-purple-500/15 text-purple-300 px-2.5 py-1 rounded-lg border border-purple-500/20">
                                Date filtered
                            </span>
                        )}
                    </div>
                </div>
            )}
        </aside>
    );
}
