import { useState, useMemo, useCallback } from 'react';
import type { ColumnDef, SortState } from '../utils/tableFilters';
import { applyColumnFilters, applySort } from '../utils/tableFilters';

export function useTableControls<T>(rows: T[], columns: ColumnDef<T>[]) {
    const [sort, setSort] = useState<SortState | null>(null);
    const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});

    const toggleSort = useCallback((key: string) => {
        setSort((prev) => {
            if (!prev || prev.key !== key) return { key, direction: 'asc' };
            if (prev.direction === 'asc') return { key, direction: 'desc' };
            return null;
        });
    }, []);

    const setColumnFilter = useCallback((key: string, value: string) => {
        setColumnFilters((prev) => ({ ...prev, [key]: value }));
    }, []);

    const clearFilters = useCallback(() => {
        setColumnFilters({});
    }, []);

    const filtered = useMemo(
        () => applyColumnFilters(rows, columnFilters, columns),
        [rows, columnFilters, columns],
    );

    const processedRows = useMemo(
        () => applySort(filtered, sort, columns),
        [filtered, sort, columns],
    );

    return {
        processedRows,
        filteredCount: filtered.length,
        sort,
        toggleSort,
        columnFilters,
        setColumnFilter,
        clearFilters,
    };
}
