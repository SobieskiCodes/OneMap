import { create } from 'zustand';

interface LoadingState {
    // Progress as a number 0-100, null means not loading
    eventsProgress: number | null;
    setEventsProgress: (progress: number | null) => void;
}

export const useLoadingStore = create<LoadingState>((set) => ({
    eventsProgress: null,
    setEventsProgress: (progress) => set({ eventsProgress: progress }),
}));
