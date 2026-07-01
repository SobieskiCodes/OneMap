import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useFilterStore } from '../../store/filters';
import { useDateRange, useTileMetadata, fetchTimelapseClusters } from '../../api/client';
import { debugLog, clearDebugLog } from '../../utils/debugLog';

type StepSize = 'day' | 'week' | 'month';

const STEP_MS: Record<StepSize, number> = {
    day: 86_400_000,
    week: 604_800_000,
    month: 2_592_000_000, // ~30 days
};

interface TimeSliderProps {
    dataSourceId?: number;
}

const EMPTY_DATES: string[] = [];

export function TimeSlider({ dataSourceId = 1 }: TimeSliderProps) {
    const {
        setTimelapseEndDate,
        setTimelapseDate,
        setTimelapseSnapshots,
        setTimelapseDates: setStoreDates,
        timelapseDates: storeDates,
        setTimelapsePlaying,
        entityTypes,
        eventTypes,
        drugNames,
        bounds,
    } = useFilterStore();
    const { data: dateRangeData } = useDateRange();
    const { data: tileMetadata } = useTileMetadata(dataSourceId);

    // Check if we have pre-generated timelapse tiles
    // Use stable reference for empty array to avoid infinite loops
    const timelapseDates = tileMetadata?.timelapse_dates ?? EMPTY_DATES;
    const hasTimelapseTiles = timelapseDates.length > 0;

    // Detect if filters are active (need server-side clusters instead of tiles)
    const hasFilters = useMemo(() => {
        return (
            (entityTypes.length > 0 && entityTypes.length < 4) ||
            (eventTypes.length > 0 && eventTypes.length < 4) ||
            drugNames.length > 0
        );
    }, [entityTypes, eventTypes, drugNames]);

    const [isPlaying, setIsPlaying] = useState(false);
    const [isLoadingSnapshots, setIsLoadingSnapshots] = useState(false);
    const [stepSize, setStepSize] = useState<StepSize>('week');
    const [speed, setSpeed] = useState(1);
    const [currentStep, setCurrentStep] = useState(-1); // -1 = no time filter (show all)
    const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

    const minDate = dateRangeData?.min_date ? new Date(dateRangeData.min_date).getTime() : 0;
    const maxDate = dateRangeData?.max_date ? new Date(dateRangeData.max_date).getTime() : 0;
    const range = maxDate - minDate;

    // Precompute discrete step boundary timestamps
    // Priority: 1) Fetched snapshot dates, 2) Pre-generated tile dates, 3) Computed client-side
    const steps = useMemo(() => {
        // Use fetched snapshot dates if available (from clusters/timelapse endpoint)
        if (storeDates.length > 0) {
            return storeDates.map(d => new Date(d).getTime());
        }
        // Use pre-generated tile snapshot dates
        if (hasTimelapseTiles) {
            return timelapseDates.map(d => new Date(d).getTime());
        }
        // Fallback to client-side computed steps
        if (range <= 0) return [];
        const ms = STEP_MS[stepSize];
        const arr: number[] = [];
        for (let t = minDate; t < maxDate; t += ms) arr.push(t);
        arr.push(maxDate);
        return arr;
    }, [storeDates, hasTimelapseTiles, timelapseDates, minDate, maxDate, range, stepSize]);

    // Sync the timelapse state when step changes
    // If using tiles: set timelapseDate (YYYY-MM-DD) for tile URL swap
    // If client-side: set timelapseEndDate (Unix ms) for in-memory filtering
    useEffect(() => {
        if (steps.length === 0) return;
        if (currentStep < 0) {
            setTimelapseEndDate(null);
            setTimelapseDate(null);
        } else {
            const idx = Math.min(currentStep, steps.length - 1);
            if (hasTimelapseTiles) {
                // Set the string date for tile URL swapping
                setTimelapseDate(timelapseDates[idx]);
                // Also set end date for any client-side filtering
                setTimelapseEndDate(steps[idx]);
            } else {
                setTimelapseEndDate(steps[idx]);
                setTimelapseDate(null);
            }
        }
    }, [currentStep, steps, hasTimelapseTiles, timelapseDates, setTimelapseEndDate, setTimelapseDate]);

    // Playback interval — simple setInterval is fine because the map is
    // doing client-side filtering (no network wait). The interval gives
    // MapLibre enough time to re-cluster between frames.
    useEffect(() => {
        if (!isPlaying || steps.length === 0) return;

        const ms = Math.max(50, 300 / speed);
        intervalRef.current = setInterval(() => {
            setCurrentStep(prev => {
                const next = prev < 0 ? 0 : prev + 1;
                if (next >= steps.length) {
                    setIsPlaying(false);
                    setTimelapsePlaying(false); // Also update store so map switches back to tiles
                    return steps.length - 1;
                }
                return next;
            });
        }, ms);

        return () => {
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
        };
    }, [isPlaying, speed, steps.length, setTimelapsePlaying]);

    const togglePlay = useCallback(async () => {
        if (isPlaying) {
            setIsPlaying(false);
            setTimelapsePlaying(false);
            return;
        }

        // Reset to beginning if at end
        if (currentStep >= steps.length - 1) {
            setCurrentStep(-1);
        }

        // Pre-fetch all timelapse snapshots before playing (for smooth playback)
        if (bounds) {
            setIsLoadingSnapshots(true);
            await clearDebugLog(); // Clear old logs
            debugLog.timelapse.info('Fetching snapshots...', { bounds, stepSize, hasFilters });
            try {
                const data = await fetchTimelapseClusters(
                    6, // Use zoom 6 for moderate clustering
                    bounds,
                    stepSize,
                    hasFilters ? { entityTypes, eventTypes, drugNames } : undefined
                );
                debugLog.timelapse.info('Loaded snapshots', {
                    total: data.total_snapshots,
                    sampleDates: data.dates.slice(0, 5),
                    firstSnapshotClusters: data.snapshots[data.dates[0]]?.clusters?.length ?? 0,
                });
                setTimelapseSnapshots(data.snapshots);
                setStoreDates(data.dates);
            } catch (err) {
                debugLog.timelapse.error('Failed to fetch snapshots', { error: String(err) });
            } finally {
                setIsLoadingSnapshots(false);
            }
            debugLog.timelapse.info('Starting playback');
            setIsPlaying(true);
            setTimelapsePlaying(true);
        } else {
            debugLog.timelapse.warn('No bounds available, cannot fetch snapshots');
        }
    }, [isPlaying, currentStep, steps.length, bounds, stepSize, hasFilters, entityTypes, eventTypes, drugNames, setTimelapseSnapshots, setStoreDates, setTimelapsePlaying]);

    const handleReset = useCallback(() => {
        setIsPlaying(false);
        setTimelapsePlaying(false);
        setCurrentStep(-1);
        setTimelapseSnapshots(null);
        setStoreDates([]);
    }, [setTimelapseSnapshots, setStoreDates, setTimelapsePlaying]);

    if (!dateRangeData || steps.length === 0) return null;

    const displayDate = currentStep >= 0 && currentStep < steps.length
        ? new Date(steps[currentStep])
        : new Date(maxDate);

    const sliderMax = steps.length - 1;
    const sliderValue = currentStep < 0 ? sliderMax : Math.min(currentStep, sliderMax);

    return (
        <div className="absolute bottom-4 left-64 right-[340px] z-10 bg-slate-900/95 backdrop-blur-sm rounded-2xl border border-slate-700/50 shadow-xl" style={{ padding: '16px 28px' }}>
            <div className="flex items-center gap-4">
                {/* Play / Pause */}
                <button
                    onClick={togglePlay}
                    disabled={isLoadingSnapshots}
                    className="w-10 h-10 rounded-full bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800 disabled:cursor-wait text-white flex items-center justify-center transition-colors shadow-lg"
                >
                    {isLoadingSnapshots ? (
                        <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                    ) : isPlaying ? (
                        <span className="text-lg">⏸</span>
                    ) : (
                        <span className="text-lg ml-0.5">▶</span>
                    )}
                </button>

                {/* Slider */}
                <div className="flex-1">
                    <input
                        type="range"
                        min="0"
                        max={sliderMax}
                        value={sliderValue}
                        onChange={(e) => {
                            setIsPlaying(false);
                            setCurrentStep(Number(e.target.value));
                        }}
                        className="w-full h-2 bg-gray-700 rounded-lg appearance-none cursor-pointer accent-blue-500"
                    />
                    <div className="flex justify-between mt-1 text-xs text-gray-400">
                        <span>{new Date(minDate).toLocaleDateString()}</span>
                        <span className="text-blue-400 font-medium">
                            {displayDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                            {isPlaying && (
                                <span className="text-slate-500 ml-2">
                                    {sliderValue + 1}/{steps.length}
                                </span>
                            )}
                        </span>
                        <span>{new Date(maxDate).toLocaleDateString()}</span>
                    </div>
                </div>

                {/* Step Size - disabled when using pre-generated tiles */}
                <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-400">Step:</span>
                    {hasTimelapseTiles ? (
                        <span className="text-xs text-blue-400 font-medium px-2 py-1" title="Using pre-generated tile snapshots">
                            Auto ({timelapseDates.length} snapshots)
                        </span>
                    ) : (
                        <select
                            value={stepSize}
                            onChange={(e) => {
                                setStepSize(e.target.value as StepSize);
                                setIsPlaying(false);
                                setCurrentStep(-1);
                            }}
                            className="bg-gray-800 border border-gray-700 text-white text-xs rounded px-2 py-1"
                        >
                            <option value="day">Day</option>
                            <option value="week">Week</option>
                            <option value="month">Month</option>
                        </select>
                    )}
                </div>

                {/* Speed */}
                <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-400">Speed:</span>
                    <select
                        value={speed}
                        onChange={(e) => setSpeed(Number(e.target.value))}
                        className="bg-gray-800 border border-gray-700 text-white text-xs rounded px-2 py-1"
                    >
                        <option value={0.5}>0.5x</option>
                        <option value={1}>1x</option>
                        <option value={2}>2x</option>
                        <option value={5}>5x</option>
                    </select>
                </div>

                {/* Reset */}
                <button
                    onClick={handleReset}
                    className="text-xs font-medium text-slate-300 hover:text-white bg-slate-800/60 hover:bg-slate-700/80 border border-slate-600/40 hover:border-slate-500/60 rounded-xl transition-all duration-200"
                    style={{ padding: '8px 18px' }}
                >
                    Reset
                </button>
            </div>
        </div>
    );
}
