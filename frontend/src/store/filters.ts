import { create } from 'zustand';
import type { FilterState } from '../types';

interface FilterStore extends FilterState {
    setEntityTypes: (types: string[]) => void;
    toggleEntityType: (type: string) => void;
    setEventTypes: (types: string[]) => void;
    toggleEventType: (type: string) => void;
    setDrugNames: (names: string[]) => void;
    setManufacturers: (manufacturers: string[]) => void;
    setDateRange: (from: string | null, to: string | null) => void;
    setDataSourceIds: (ids: number[]) => void;
    setBounds: (bounds: [number, number, number, number] | null) => void;
    resetFilters: () => void;
    // Client-side timelapse cutoff (Unix ms) — filters cached map data without network requests
    timelapseEndDate: number | null;
    setTimelapseEndDate: (ts: number | null) => void;
    // Tile-based timelapse date (YYYY-MM-DD string) — triggers tile source swap
    timelapseDate: string | null;
    setTimelapseDate: (date: string | null) => void;
    // Pre-computed timelapse snapshots for smooth playback
    timelapseSnapshots: Record<string, { clusters: any[]; total: number }> | null;
    setTimelapseSnapshots: (snapshots: Record<string, { clusters: any[]; total: number }> | null) => void;
    timelapseDates: string[];
    setTimelapseDates: (dates: string[]) => void;
    // Whether timelapse is actively playing (for performance optimizations)
    timelapsePlaying: boolean;
    setTimelapsePlaying: (playing: boolean) => void;
}

const initialState: FilterState = {
    entityTypes: ['manufacturer', 'distributor', 'pharmacy', 'hospital'],
    eventTypes: ['manufactured', 'shipped', 'received', 'dispensed'],
    drugNames: [],
    manufacturers: [],
    dateFrom: null,
    dateTo: null,
    dataSourceIds: [],
    bounds: null,
};

export const useFilterStore = create<FilterStore>((set) => ({
    ...initialState,

    setEntityTypes: (types) => set({ entityTypes: types }),

    toggleEntityType: (type) => set((state) => ({
        entityTypes: state.entityTypes.includes(type)
            ? state.entityTypes.filter((t) => t !== type)
            : [...state.entityTypes, type],
    })),

    setEventTypes: (types) => set({ eventTypes: types }),

    toggleEventType: (type) => set((state) => ({
        eventTypes: state.eventTypes.includes(type)
            ? state.eventTypes.filter((t) => t !== type)
            : [...state.eventTypes, type],
    })),

    setDrugNames: (names) => set({ drugNames: names }),

    setManufacturers: (manufacturers) => set({ manufacturers }),

    setDateRange: (from, to) => set({ dateFrom: from, dateTo: to }),

    setDataSourceIds: (ids) => set({ dataSourceIds: ids }),

    setBounds: (bounds) => set({ bounds }),

    resetFilters: () => set(initialState),

    timelapseEndDate: null,
    setTimelapseEndDate: (date) => set({ timelapseEndDate: date }),

    timelapseDate: null,
    setTimelapseDate: (date) => set({ timelapseDate: date }),

    timelapseSnapshots: null,
    setTimelapseSnapshots: (snapshots) => set({ timelapseSnapshots: snapshots }),

    timelapseDates: [],
    setTimelapseDates: (dates) => set({ timelapseDates: dates }),

    timelapsePlaying: false,
    setTimelapsePlaying: (playing) => set({ timelapsePlaying: playing }),
}));
