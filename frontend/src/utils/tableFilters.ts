export interface ColumnDef<T> {
    key: string;
    label: string;
    type: 'text' | 'number' | 'date';
    accessor: (row: T) => unknown;
    align?: 'left' | 'right';
}

export interface SortState {
    key: string;
    direction: 'asc' | 'desc';
}

interface ParsedFilter {
    operator: '>' | '<' | '>=' | '<=' | '=' | '!=' | 'contains';
    value: string;
}

export function parseFilterExpression(expr: string): ParsedFilter {
    const trimmed = expr.trim();
    if (trimmed.startsWith('>=')) return { operator: '>=', value: trimmed.slice(2).trim() };
    if (trimmed.startsWith('<=')) return { operator: '<=', value: trimmed.slice(2).trim() };
    if (trimmed.startsWith('!=')) return { operator: '!=', value: trimmed.slice(2).trim() };
    if (trimmed.startsWith('>'))  return { operator: '>',  value: trimmed.slice(1).trim() };
    if (trimmed.startsWith('<'))  return { operator: '<',  value: trimmed.slice(1).trim() };
    if (trimmed.startsWith('='))  return { operator: '=',  value: trimmed.slice(1).trim() };
    return { operator: 'contains', value: trimmed };
}

export function matchesFilter(
    cellValue: unknown,
    expression: string,
    columnType: 'text' | 'number' | 'date',
): boolean {
    if (!expression.trim()) return true;

    const { operator, value: filterValue } = parseFilterExpression(expression);

    if (columnType === 'number') {
        if (operator === 'contains') {
            return String(cellValue ?? '').includes(filterValue);
        }
        const cellNum = Number(cellValue);
        const filterNum = Number(filterValue);
        if (isNaN(cellNum) || isNaN(filterNum)) return false;
        switch (operator) {
            case '>':  return cellNum > filterNum;
            case '<':  return cellNum < filterNum;
            case '>=': return cellNum >= filterNum;
            case '<=': return cellNum <= filterNum;
            case '=':  return cellNum === filterNum;
            case '!=': return cellNum !== filterNum;
            default:   return false;
        }
    }

    if (columnType === 'date') {
        const cellStr = String(cellValue ?? '');
        if (operator === 'contains') {
            return cellStr.toLowerCase().includes(filterValue.toLowerCase());
        }
        const cellDate = new Date(cellStr).getTime();
        const filterDate = new Date(filterValue).getTime();
        if (isNaN(cellDate) || isNaN(filterDate)) return false;
        switch (operator) {
            case '>':  return cellDate > filterDate;
            case '<':  return cellDate < filterDate;
            case '>=': return cellDate >= filterDate;
            case '<=': return cellDate <= filterDate;
            case '=':  return cellStr.startsWith(filterValue);
            case '!=': return !cellStr.startsWith(filterValue);
            default:   return false;
        }
    }

    // text
    const cellStr = String(cellValue ?? '').toLowerCase();
    const filterLower = filterValue.toLowerCase();
    switch (operator) {
        case 'contains': return cellStr.includes(filterLower);
        case '=':        return cellStr === filterLower;
        case '!=':       return !cellStr.includes(filterLower);
        default:         return cellStr.includes(filterLower);
    }
}

export function applyColumnFilters<T>(
    rows: T[],
    filters: Record<string, string>,
    columns: ColumnDef<T>[],
): T[] {
    const activeFilters = Object.entries(filters).filter(([, v]) => v.trim() !== '');
    if (activeFilters.length === 0) return rows;

    const colMap = new Map(columns.map((c) => [c.key, c]));

    return rows.filter((row) =>
        activeFilters.every(([key, expr]) => {
            const col = colMap.get(key);
            if (!col) return true;
            return matchesFilter(col.accessor(row), expr, col.type);
        }),
    );
}

export function applySort<T>(
    rows: T[],
    sort: SortState | null,
    columns: ColumnDef<T>[],
): T[] {
    if (!sort) return rows;

    const col = columns.find((c) => c.key === sort.key);
    if (!col) return rows;

    const dir = sort.direction === 'asc' ? 1 : -1;

    return [...rows].sort((a, b) => {
        const aVal = col.accessor(a);
        const bVal = col.accessor(b);

        if (aVal == null && bVal == null) return 0;
        if (aVal == null) return 1;
        if (bVal == null) return -1;

        if (col.type === 'number') {
            return (Number(aVal) - Number(bVal)) * dir;
        }
        if (col.type === 'date') {
            return (new Date(String(aVal)).getTime() - new Date(String(bVal)).getTime()) * dir;
        }
        return String(aVal).localeCompare(String(bVal)) * dir;
    });
}
