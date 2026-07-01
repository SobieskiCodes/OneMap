import { useState, useEffect } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import type { DrugEvent } from '../../types';
import type { ColumnDef } from '../../utils/tableFilters';
import { useTableControls } from '../../hooks/useTableControls';

export const ENTITY_COLORS: Record<string, string> = {
    manufacturer: '#3B82F6',
    distributor: '#F59E0B',
    pharmacy: '#10B981',
    hospital: '#EF4444',
};

export const EVENT_LABELS: Record<string, { label: string; color: string }> = {
    manufactured: { label: 'Manufactured', color: 'text-blue-400' },
    shipped: { label: 'Shipped', color: 'text-amber-400' },
    received: { label: 'Received', color: 'text-emerald-400' },
    dispensed: { label: 'Dispensed', color: 'text-purple-400' },
};

const DRUG_EVENT_COLUMNS: ColumnDef<DrugEvent>[] = [
    { key: 'drug_name',   label: 'Drug',     type: 'text',   accessor: (e) => e.drug_name },
    { key: 'entity_name', label: 'Entity',   type: 'text',   accessor: (e) => e.entity_name },
    { key: 'entity_type', label: 'Type',     type: 'text',   accessor: (e) => e.entity_type },
    { key: 'event_type',  label: 'Event',    type: 'text',   accessor: (e) => e.event_type },
    { key: 'location',    label: 'Location', type: 'text',   accessor: (e) => [e.city, e.state].filter(Boolean).join(', ') },
    { key: 'event_date',  label: 'Date',     type: 'date',   accessor: (e) => e.event_date },
    { key: 'quantity',    label: 'Qty',      type: 'number', accessor: (e) => e.quantity, align: 'right' },
];

const FILTER_HINTS: Record<string, string> = {
    drug_name:   'aspirin',
    entity_name: '!=Pfizer',
    entity_type: 'pharmacy',
    event_type:  'shipped',
    location:    'CA',
    event_date:  '>2024-01',
    quantity:    '>100',
};

interface EventsTableProps {
    events: DrugEvent[];
    stickyHeader?: boolean;
    emptyMessage?: string;
    pageSize?: number;
    onFilteredCountChange?: (count: number) => void;
}

export function EventsTable({
    events,
    stickyHeader,
    emptyMessage,
    pageSize,
    onFilteredCountChange,
}: EventsTableProps) {
    const {
        processedRows,
        filteredCount,
        sort,
        toggleSort,
        columnFilters,
        setColumnFilter,
    } = useTableControls(events, DRUG_EVENT_COLUMNS);

    // Report filtered count to parent
    useEffect(() => {
        onFilteredCountChange?.(filteredCount);
    }, [filteredCount, onFilteredCountChange]);

    // Internal pagination state (only used when pageSize is provided)
    const [page, setPage] = useState(1);
    const [pageInput, setPageInput] = useState('');

    // Reset page when filters/sort change or events change
    useEffect(() => {
        setPage(1);
        setPageInput('');
    }, [columnFilters, sort, events]);

    const totalPages = pageSize ? Math.max(1, Math.ceil(processedRows.length / pageSize)) : 1;
    const safePage = Math.min(page, totalPages);

    const displayRows = pageSize
        ? processedRows.slice((safePage - 1) * pageSize, safePage * pageSize)
        : processedRows;

    const goToPage = (p: number) => {
        setPage(Math.max(1, Math.min(totalPages, p)));
        setPageInput('');
    };

    const hasActiveFilters = Object.values(columnFilters).some((v) => v.trim() !== '');

    return (
        <>
            <table className="w-full text-sm">
                <thead className={stickyHeader ? 'sticky top-0 bg-slate-800/95 backdrop-blur-sm z-10' : undefined}>
                    {/* Header row */}
                    <tr className="border-b border-slate-700/30">
                        {DRUG_EVENT_COLUMNS.map((col) => {
                            const isActive = sort?.key === col.key;
                            const indicator = isActive
                                ? sort.direction === 'asc' ? ' \u25B2' : ' \u25BC'
                                : '';
                            return (
                                <th
                                    key={col.key}
                                    onClick={() => toggleSort(col.key)}
                                    className={`text-xs font-semibold uppercase tracking-wider cursor-pointer select-none hover:text-slate-300 transition-colors ${
                                        col.align === 'right' ? 'text-right' : 'text-left'
                                    } ${isActive ? 'text-blue-400' : 'text-slate-500'}`}
                                    style={{ padding: col.key === 'drug_name' || col.key === 'quantity' ? '14px 24px' : '14px 16px' }}
                                >
                                    {col.label}{indicator}
                                </th>
                            );
                        })}
                    </tr>
                    {/* Filter row */}
                    <tr className="border-b border-slate-700/20">
                        {DRUG_EVENT_COLUMNS.map((col) => (
                            <th
                                key={`filter-${col.key}`}
                                style={{ padding: col.key === 'drug_name' || col.key === 'quantity' ? '6px 24px' : '6px 16px' }}
                            >
                                <input
                                    type="text"
                                    value={columnFilters[col.key] ?? ''}
                                    onChange={(e) => setColumnFilter(col.key, e.target.value)}
                                    placeholder={FILTER_HINTS[col.key] ?? ''}
                                    className={`w-full bg-slate-700/30 border border-slate-700/40 rounded text-xs text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500/50 transition-colors ${
                                        col.align === 'right' ? 'text-right' : 'text-left'
                                    }`}
                                    style={{ padding: '4px 8px' }}
                                />
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {displayRows.map((event, idx) => {
                        const eventMeta = EVENT_LABELS[event.event_type] ?? { label: event.event_type, color: 'text-slate-400' };

                        return (
                            <tr
                                key={event.id}
                                className={`border-b border-slate-700/20 hover:bg-slate-700/20 transition-colors duration-150 ${idx % 2 === 0 ? 'bg-slate-800/20' : ''}`}
                            >
                                <td className="font-medium text-white whitespace-nowrap" style={{ padding: '14px 24px' }}>
                                    {event.drug_name}
                                </td>
                                <td className="text-slate-300 truncate" style={{ padding: '14px 16px', maxWidth: '220px' }}>
                                    {event.entity_name}
                                </td>
                                <td style={{ padding: '14px 16px' }}>
                                    <span
                                        className="inline-flex items-center gap-2 rounded-lg text-xs font-medium capitalize"
                                        style={{
                                            backgroundColor: `${ENTITY_COLORS[event.entity_type]}15`,
                                            color: ENTITY_COLORS[event.entity_type],
                                            padding: '5px 10px',
                                        }}
                                    >
                                        <span
                                            className="rounded-full"
                                            style={{ backgroundColor: ENTITY_COLORS[event.entity_type], width: '6px', height: '6px' }}
                                        />
                                        {event.entity_type}
                                    </span>
                                </td>
                                <td style={{ padding: '14px 16px' }}>
                                    <span className={`text-sm font-medium ${eventMeta.color}`}>
                                        {eventMeta.label}
                                    </span>
                                </td>
                                <td className="text-slate-400 text-sm" style={{ padding: '14px 16px' }}>
                                    {[event.city, event.state].filter(Boolean).join(', ') || '\u2014'}
                                </td>
                                <td className="text-slate-400 tabular-nums" style={{ padding: '14px 16px' }}>
                                    {new Date(event.event_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                                </td>
                                <td className="text-right text-slate-300 tabular-nums font-medium" style={{ padding: '14px 24px' }}>
                                    {event.quantity?.toLocaleString() || '\u2014'}
                                </td>
                            </tr>
                        );
                    })}
                    {displayRows.length === 0 && (
                        <tr>
                            <td colSpan={7} className="text-center text-slate-500 py-10">
                                {hasActiveFilters ? 'No events match the current filters' : (emptyMessage ?? 'No events')}
                            </td>
                        </tr>
                    )}
                </tbody>
            </table>

            {/* Internal pagination (only when pageSize is provided and there are multiple pages) */}
            {pageSize && processedRows.length > pageSize && (
                <div className="flex items-center justify-between border-t border-slate-700/30 shrink-0" style={{ padding: '14px 24px' }}>
                    <div className="text-xs text-slate-500">
                        Showing{' '}
                        <span className="text-slate-300 font-medium">{(safePage - 1) * pageSize + 1}</span>{'\u2013'}
                        <span className="text-slate-300 font-medium">{Math.min(safePage * pageSize, processedRows.length)}</span>{' '}
                        of <span className="text-slate-300 font-medium">{processedRows.length.toLocaleString()}</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => goToPage(1)}
                            disabled={safePage === 1}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700/50 disabled:opacity-30 disabled:pointer-events-none transition-all"
                            title="First page"
                        >
                            <ChevronsLeft className="w-4 h-4" />
                        </button>
                        <button
                            onClick={() => goToPage(safePage - 1)}
                            disabled={safePage === 1}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700/50 disabled:opacity-30 disabled:pointer-events-none transition-all"
                            title="Previous page"
                        >
                            <ChevronLeft className="w-4 h-4" />
                        </button>

                        <div className="flex items-center gap-2 text-xs text-slate-400">
                            <span>Page</span>
                            <input
                                type="text"
                                value={pageInput || safePage}
                                onChange={(e) => setPageInput(e.target.value.replace(/[^0-9]/g, ''))}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        goToPage(Number(pageInput) || 1);
                                    }
                                }}
                                onBlur={() => {
                                    if (pageInput) {
                                        goToPage(Number(pageInput) || 1);
                                    }
                                }}
                                className="bg-slate-800/50 border border-slate-700/50 rounded-lg text-center text-sm text-slate-200 focus:outline-none focus:border-blue-500/50 transition-all"
                                style={{ width: '52px', padding: '4px 8px' }}
                            />
                            <span>of {totalPages.toLocaleString()}</span>
                        </div>

                        <button
                            onClick={() => goToPage(safePage + 1)}
                            disabled={safePage === totalPages}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700/50 disabled:opacity-30 disabled:pointer-events-none transition-all"
                            title="Next page"
                        >
                            <ChevronRight className="w-4 h-4" />
                        </button>
                        <button
                            onClick={() => goToPage(totalPages)}
                            disabled={safePage === totalPages}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700/50 disabled:opacity-30 disabled:pointer-events-none transition-all"
                            title="Last page"
                        >
                            <ChevronsRight className="w-4 h-4" />
                        </button>
                    </div>
                </div>
            )}
        </>
    );
}
