import { useState, useEffect } from 'react';
import { useDataSources, useRegenerateTiles, useDeleteAllGenerated } from '../../api/sources';
import { useQueryClient } from '@tanstack/react-query';

export function DevToolsPanel() {
    const { data: sources, isLoading } = useDataSources();
    const regenerateTiles = useRegenerateTiles();
    const deleteAllGenerated = useDeleteAllGenerated();
    const queryClient = useQueryClient();
    const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);

    const generatedSources = sources?.filter(s => s.source_type === 'generated') || [];

    // Auto-refresh when any source is generating
    const hasGenerating = sources?.some(s => s.status === 'generating');
    useEffect(() => {
        if (!hasGenerating) return;
        const interval = setInterval(() => {
            queryClient.invalidateQueries({ queryKey: ['dataSources'] });
        }, 5000); // Poll every 5s while generating
        return () => clearInterval(interval);
    }, [hasGenerating, queryClient]);

    const handleRegenerateTiles = (id: number, includeTimelapse: boolean) => {
        regenerateTiles.mutate({ id, timelapse: includeTimelapse });
    };

    const handleDeleteAllGenerated = () => {
        if (confirmDeleteAll) {
            deleteAllGenerated.mutate(undefined, {
                onSuccess: () => setConfirmDeleteAll(false),
            });
        } else {
            setConfirmDeleteAll(true);
            setTimeout(() => setConfirmDeleteAll(false), 3000);
        }
    };

    if (isLoading) {
        return <div className="text-sm text-gray-400">Loading...</div>;
    }

    return (
        <div className="space-y-4">
            {/* Sources with Tile Status */}
            <div>
                <div className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-2">
                    All Data Sources
                </div>
                {sources && sources.length > 0 ? (
                    <div className="space-y-2">
                        {sources.map((source) => (
                            <div
                                key={source.id}
                                className={`px-3 py-2.5 rounded-lg border ${
                                    source.enabled
                                        ? 'bg-gray-800/50 border-gray-700/50'
                                        : 'bg-gray-900/30 border-gray-800/30'
                                }`}
                            >
                                {/* Header row */}
                                <div className="flex items-center justify-between mb-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span className={`w-2 h-2 rounded-full flex-shrink-0 ${
                                            source.enabled ? 'bg-emerald-400' : 'bg-gray-600'
                                        }`} />
                                        <span className={`text-sm font-medium truncate ${
                                            source.enabled ? 'text-gray-200' : 'text-gray-500'
                                        }`}>
                                            {source.name}
                                        </span>
                                    </div>
                                    <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                                        source.source_type === 'generated'
                                            ? 'bg-purple-500/20 text-purple-400'
                                            : 'bg-slate-700 text-slate-400'
                                    }`}>
                                        {source.source_type}
                                    </span>
                                </div>

                                {/* Status row */}
                                <div className="flex items-center gap-2 text-xs mb-2">
                                    <span className="text-slate-500">{source.event_count?.toLocaleString() || 0} events</span>

                                    {/* Tile status */}
                                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded ${
                                        source.tiles_ready
                                            ? 'bg-emerald-500/20 text-emerald-400'
                                            : source.status === 'generating'
                                                ? 'bg-blue-500/20 text-blue-400'
                                                : source.status === 'error'
                                                    ? 'bg-red-500/20 text-red-400'
                                                    : 'bg-amber-500/20 text-amber-400'
                                    }`}>
                                        <svg className={`w-2.5 h-2.5 ${source.status === 'generating' ? 'animate-spin' : ''}`} viewBox="0 0 24 24" fill="currentColor">
                                            <path d="M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z"/>
                                        </svg>
                                        {source.tiles_ready
                                            ? 'tiles'
                                            : source.status === 'generating'
                                                ? (source.status_message?.match(/\d+\/\d+/)?.[0] || 'generating...')
                                                : source.status === 'error'
                                                    ? 'error'
                                                    : 'no tiles'}
                                    </span>

                                    {/* Timelapse status */}
                                    {source.timelapse_ready ? (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-400">
                                            <svg className="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                <circle cx="12" cy="12" r="10"/>
                                                <polyline points="12 6 12 12 16 14"/>
                                            </svg>
                                            timelapse
                                        </span>
                                    ) : source.tiles_ready && (
                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-gray-700/50 text-gray-500">
                                            <svg className="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                <circle cx="12" cy="12" r="10"/>
                                                <polyline points="12 6 12 12 16 14"/>
                                            </svg>
                                            no timelapse
                                        </span>
                                    )}
                                </div>

                                {/* Action buttons */}
                                <div className="flex items-center gap-2">
                                    <button
                                        onClick={() => handleRegenerateTiles(source.id, false)}
                                        disabled={regenerateTiles.isPending || source.status === 'generating'}
                                        className="flex-1 px-2 py-1.5 text-[11px] font-medium rounded bg-slate-700/50 text-slate-300 hover:bg-slate-700 hover:text-white disabled:bg-slate-800 disabled:text-slate-600 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1.5"
                                        title="Regenerate map tiles only"
                                    >
                                        <svg className="w-3 h-3" viewBox="0 0 24 24" fill="currentColor">
                                            <path d="M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z"/>
                                        </svg>
                                        Tiles Only
                                    </button>
                                    <button
                                        onClick={() => handleRegenerateTiles(source.id, true)}
                                        disabled={regenerateTiles.isPending || source.status === 'generating'}
                                        className="flex-1 px-2 py-1.5 text-[11px] font-medium rounded bg-violet-600/30 text-violet-300 hover:bg-violet-600/50 hover:text-white disabled:bg-slate-800 disabled:text-slate-600 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1.5"
                                        title="Regenerate tiles with timelapse snapshots"
                                    >
                                        <svg className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                            <circle cx="12" cy="12" r="10"/>
                                            <polyline points="12 6 12 12 16 14"/>
                                        </svg>
                                        + Timelapse
                                    </button>
                                </div>

                                {/* Error message */}
                                {source.status === 'error' && source.status_message && (
                                    <div className="mt-2 text-[10px] text-red-400/80 truncate" title={source.status_message}>
                                        {source.status_message}
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="text-center py-3 text-gray-500 text-sm">
                        No data sources
                    </div>
                )}
            </div>

            {/* Delete All Generated */}
            {generatedSources.length > 0 && (
                <div className="pt-2 border-t border-slate-800">
                    <button
                        onClick={handleDeleteAllGenerated}
                        disabled={deleteAllGenerated.isPending}
                        className={`w-full px-3 py-2 text-sm font-medium rounded-lg transition-all flex items-center justify-center gap-2 ${
                            confirmDeleteAll
                                ? 'bg-red-500/20 text-red-400 border border-red-500/40'
                                : 'bg-slate-800/50 text-slate-400 hover:text-red-400 hover:bg-red-500/10 border border-slate-700/50'
                        }`}
                    >
                        {deleteAllGenerated.isPending ? (
                            <>
                                <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                </svg>
                                Deleting...
                            </>
                        ) : confirmDeleteAll ? (
                            <>Click to confirm delete {generatedSources.length} generated source(s)</>
                        ) : (
                            <>
                                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="3,6 5,6 21,6" />
                                    <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
                                </svg>
                                Delete All Generated
                            </>
                        )}
                    </button>
                </div>
            )}
        </div>
    );
}
