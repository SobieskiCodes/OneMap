import { useEventStats } from '../../api/client';
import { Activity, Pill, MapPin } from 'lucide-react';

interface StatsCardsProps {
    className?: string;
}

interface CardDef {
    label: string;
    icon: typeof Activity;
    gradient: string;
    shadow: string;
    getValue: (stats: { total_events: number; unique_drugs: number; unique_entities: number; event_type_counts: Record<string, number> }) => number | undefined;
}

const cards: CardDef[] = [
    {
        label: 'Total Events',
        icon: Activity,
        gradient: 'from-blue-500 to-indigo-600',
        shadow: 'shadow-blue-500/20',
        getValue: (s) => s.total_events,
    },
    {
        label: 'Unique Drugs',
        icon: Pill,
        gradient: 'from-emerald-500 to-teal-600',
        shadow: 'shadow-emerald-500/20',
        getValue: (s) => s.unique_drugs,
    },
    {
        label: 'Locations',
        icon: MapPin,
        gradient: 'from-violet-500 to-purple-600',
        shadow: 'shadow-violet-500/20',
        getValue: (s) => s.unique_entities,
    },
];

export function StatsCards({ className = '' }: StatsCardsProps) {
    const { data: stats, isLoading } = useEventStats();

    return (
        <div className={`grid grid-cols-3 gap-4 ${className}`}>
            {cards.map((card) => {
                const Icon = card.icon;
                const value = stats ? card.getValue(stats) : undefined;

                return (
                    <div
                        key={card.label}
                        className="relative overflow-hidden rounded-2xl bg-slate-800/50 backdrop-blur-sm border border-slate-700/30 hover:border-slate-600/50 transition-all duration-200 group"
                        style={{ padding: '20px 24px' }}
                    >
                        <div className="flex items-start justify-between">
                            <div>
                                <p className="text-xs text-slate-500 font-medium uppercase tracking-wider mb-2">{card.label}</p>
                                <p className="text-2xl font-bold text-white">
                                    {isLoading ? (
                                        <span className="inline-block w-16 h-7 bg-slate-700/50 rounded-lg animate-pulse" />
                                    ) : (
                                        value?.toLocaleString() ?? '—'
                                    )}
                                </p>
                            </div>
                            <div className={`w-10 h-10 rounded-xl bg-gradient-to-br ${card.gradient} flex items-center justify-center shadow-lg ${card.shadow} opacity-80 group-hover:opacity-100 transition-opacity`}>
                                <Icon className="w-5 h-5 text-white" />
                            </div>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
