import { Map, Table2, Moon, Sun } from 'lucide-react';
import { useThemeStore } from '../../store/theme';
import { useEventStats } from '../../api/client';
import { useDataSources } from '../../api/sources';

interface HeaderBarProps {
    showTable: boolean;
    onToggleView: (showTable: boolean) => void;
}

export function HeaderBar({ showTable, onToggleView }: HeaderBarProps) {
    const { theme, toggleTheme } = useThemeStore();
    const { data: stats } = useEventStats();
    const { data: dataSources } = useDataSources();

    const hasEnabledSources = dataSources?.some(s => s.enabled) ?? false;

    return (
        <div className="h-14 bg-slate-900/95 backdrop-blur-sm border-b border-slate-800/50 flex items-center justify-between px-4 z-20">
            {/* Left side - View info */}
            <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                    <div className={`w-2 h-2 rounded-full ${hasEnabledSources ? 'bg-emerald-500 animate-pulse' : 'bg-slate-600'}`} />
                    <span className="text-sm font-medium text-white">
                        {showTable ? 'Data Table' : 'Map View'}
                    </span>
                </div>
                {hasEnabledSources && stats && stats.total_events > 0 ? (
                    <div className="flex items-center gap-3 text-sm">
                        <span className="text-slate-500">|</span>
                        <span className="text-slate-400">
                            <span className="text-white font-medium">{stats.total_events.toLocaleString()}</span> events
                        </span>
                        <span className="text-slate-400">
                            <span className="text-white font-medium">{stats.unique_entities}</span> locations
                        </span>
                    </div>
                ) : !hasEnabledSources ? (
                    <div className="flex items-center gap-3 text-sm">
                        <span className="text-slate-500">|</span>
                        <span className="text-slate-500">No data sources enabled</span>
                    </div>
                ) : null}
            </div>

            {/* Right side - View toggles + theme */}
            <div className="flex items-center gap-2">
                {/* View Toggle Pills */}
                <div className="flex items-center gap-1 bg-slate-800 rounded-xl p-1.5">
                    <button
                        onClick={() => onToggleView(false)}
                        className={`flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-all duration-200 ${!showTable
                            ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/25'
                            : 'text-slate-400 hover:text-white'
                            }`}
                    >
                        <Map className="w-4 h-4" />
                        <span>Map</span>
                    </button>
                    <button
                        onClick={() => onToggleView(true)}
                        className={`flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-all duration-200 ${showTable
                            ? 'bg-blue-600 text-white shadow-lg shadow-blue-500/25'
                            : 'text-slate-400 hover:text-white'
                            }`}
                    >
                        <Table2 className="w-4 h-4" />
                        <span>Table</span>
                    </button>
                </div>

                {/* Separator */}
                <div className="w-px h-6 bg-slate-700 mx-1" />

                {/* Theme Toggle */}
                <button
                    onClick={toggleTheme}
                    className="w-9 h-9 rounded-lg bg-slate-800 hover:bg-slate-700 flex items-center justify-center transition-all duration-200 text-slate-400 hover:text-white"
                    title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
                >
                    {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                </button>
            </div>
        </div>
    );
}
