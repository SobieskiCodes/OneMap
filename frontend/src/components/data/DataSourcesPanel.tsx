import { useState, useEffect } from 'react';
import { useDataSources, useToggleDataSource, useDeleteDataSource } from '../../api/sources';
import { useQueryClient } from '@tanstack/react-query';
import { AddDataSourceWizard } from './AddDataSourceWizard';
import { debugLog } from '../../utils/debugLog';
import type { DataSourceStatus } from '../../types';

function getStatusIndicator(status: DataSourceStatus, enabled: boolean): { color: string; animate: boolean; title: string } {
    if (status === 'error') {
        return { color: 'bg-red-400', animate: false, title: 'Error - check status message' };
    }
    if (status === 'generating') {
        return { color: 'bg-blue-400', animate: true, title: 'Generating map tiles...' };
    }
    if (status === 'pending') {
        return { color: 'bg-amber-400', animate: false, title: 'Pending - awaiting setup' };
    }
    // status === 'ready'
    return {
        color: enabled ? 'bg-green-400' : 'bg-gray-600',
        animate: false,
        title: enabled ? 'Ready' : 'Disabled'
    };
}

export function DataSourcesPanel() {
    const { data: sources, isLoading } = useDataSources();
    const toggleMutation = useToggleDataSource();
    const deleteMutation = useDeleteDataSource();
    const queryClient = useQueryClient();

    const [wizardOpen, setWizardOpen] = useState(false);
    const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

    // Only poll when a source is actively generating (not constantly)
    const hasGenerating = sources?.some(s => s.status === 'generating');
    useEffect(() => {
        if (!hasGenerating) return;
        const interval = setInterval(() => {
            queryClient.invalidateQueries({ queryKey: ['dataSources'] });
        }, 5000); // Poll every 5s while generating
        return () => clearInterval(interval);
    }, [hasGenerating, queryClient]);

    const handleToggle = (id: number, currentEnabled: boolean) => {
        const newEnabled = !currentEnabled;
        const startTime = performance.now();
        debugLog.dataSources.info('Toggle started', { id, from: currentEnabled, to: newEnabled });

        toggleMutation.mutate({ id, enabled: newEnabled }, {
            onSuccess: () => {
                const duration = performance.now() - startTime;
                debugLog.dataSources.info('Toggle completed', { id, newEnabled, durationMs: Math.round(duration) });
            },
            onError: (error) => {
                debugLog.dataSources.error('Toggle failed', { id, error: String(error) });
            }
        });
    };

    const handleDelete = (id: number) => {
        if (confirmDeleteId === id) {
            deleteMutation.mutate(id, {
                onSuccess: () => setConfirmDeleteId(null),
            });
        } else {
            setConfirmDeleteId(id);
            // Auto-reset after 3 seconds if not confirmed
            setTimeout(() => {
                setConfirmDeleteId((current) => current === id ? null : current);
            }, 3000);
        }
    };

    if (isLoading) {
        return (
            <div className="text-sm text-gray-400">Loading sources...</div>
        );
    }

    return (
        <div className="space-y-3">
            {/* Source List */}
            {sources && sources.length > 0 ? (
                <div className="space-y-1.5">
                    {sources.map((source) => (
                        <div
                            key={source.id}
                            className="flex items-center gap-3 px-3 py-2.5 bg-gray-800/50 rounded-lg border border-gray-700/50 hover:border-gray-600 transition-colors group"
                        >
                            {/* Status dot */}
                            {(() => {
                                const status = getStatusIndicator(source.status || 'ready', source.enabled);
                                return (
                                    <span
                                        className={`w-2 h-2 rounded-full flex-shrink-0 ${status.color} ${status.animate ? 'animate-pulse' : ''}`}
                                        title={status.title}
                                    />
                                );
                            })()}

                            {/* Name and event count */}
                            <div className="flex-1 min-w-0">
                                <div className="text-sm font-medium truncate text-gray-200">{source.name}</div>
                                <div className="text-xs text-gray-500 flex items-center gap-1.5">
                                    {source.status === 'error' && source.status_message ? (
                                        <span className="text-red-400" title={source.status_message}>Error</span>
                                    ) : source.status === 'generating' ? (
                                        <span className="text-blue-400" title={source.status_message || ''}>
                                            {source.status_message || 'Generating tiles...'}
                                        </span>
                                    ) : source.status === 'pending' ? (
                                        <span className="text-amber-400">Pending</span>
                                    ) : (
                                        <>
                                            <span>{source.event_count?.toLocaleString() || 0} events</span>
                                            {/* Tile status indicator */}
                                            <span
                                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                                    source.tiles_ready
                                                        ? 'bg-emerald-500/20 text-emerald-400'
                                                        : 'bg-amber-500/20 text-amber-400'
                                                }`}
                                                title={source.tiles_ready ? 'Vector tiles ready' : 'No tiles - using server clustering'}
                                            >
                                                <svg className="w-2.5 h-2.5" viewBox="0 0 24 24" fill="currentColor">
                                                    <path d="M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z"/>
                                                </svg>
                                                {source.tiles_ready ? 'tiles' : 'no tiles'}
                                            </span>
                                            {/* Timelapse status indicator */}
                                            {source.timelapse_ready && (
                                                <span
                                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-violet-500/20 text-violet-400"
                                                    title="Timelapse animation tiles ready"
                                                >
                                                    <svg className="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                                        <circle cx="12" cy="12" r="10"/>
                                                        <polyline points="12 6 12 12 16 14"/>
                                                    </svg>
                                                    timelapse
                                                </span>
                                            )}
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* Toggle switch */}
                            <button
                                onClick={() => handleToggle(source.id, source.enabled)}
                                disabled={toggleMutation.isPending}
                                className={`relative w-9 h-5 rounded-full transition-colors flex-shrink-0 ${
                                    source.enabled ? 'bg-blue-600' : 'bg-gray-600'
                                }`}
                                title={source.enabled ? 'Disable source' : 'Enable source'}
                            >
                                <span
                                    className={`absolute top-0.5 left-0.5 w-4 h-4 bg-white rounded-full shadow transition-transform ${
                                        source.enabled ? 'translate-x-4' : 'translate-x-0'
                                    }`}
                                />
                            </button>

                            {/* Delete button */}
                            <button
                                onClick={() => handleDelete(source.id)}
                                disabled={deleteMutation.isPending}
                                className={`flex-shrink-0 w-7 h-7 flex items-center justify-center rounded-lg transition-all text-xs ${
                                    confirmDeleteId === source.id
                                        ? 'bg-red-500/20 text-red-400 ring-1 ring-red-500/40'
                                        : 'text-gray-500 hover:text-red-400 hover:bg-red-500/10 opacity-0 group-hover:opacity-100'
                                }`}
                                title={confirmDeleteId === source.id ? 'Click again to confirm delete' : 'Delete source'}
                            >
                                {confirmDeleteId === source.id ? (
                                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                        <polyline points="20,6 9,17 4,12" />
                                    </svg>
                                ) : (
                                    <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                        <polyline points="3,6 5,6 21,6" />
                                        <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
                                    </svg>
                                )}
                            </button>
                        </div>
                    ))}
                </div>
            ) : (
                <div className="text-center py-4 text-gray-500 text-sm">
                    No data sources configured
                </div>
            )}

            {/* Add Data Source button */}
            <button
                onClick={() => setWizardOpen(true)}
                className="w-full px-3 py-2 border border-dashed border-gray-600 text-gray-400 hover:border-blue-500 hover:text-blue-400 rounded-lg text-sm transition-colors flex items-center justify-center gap-2"
            >
                <span>+</span> Add Data Source
            </button>

            {/* Wizard Modal */}
            <AddDataSourceWizard
                open={wizardOpen}
                onClose={() => setWizardOpen(false)}
            />
        </div>
    );
}
