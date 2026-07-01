import { useState } from 'react';
import {
    Search, Map, Flame, Package, Database, Settings, BarChart3,
    ChevronDown, ChevronUp, LogOut, Sparkles, Wrench
} from 'lucide-react';
import { DataSourcesPanel } from '../data/DataSourcesPanel';
import { DevToolsPanel } from '../data/DevToolsPanel';

interface SidebarProps {
    activeView: 'map' | 'heatmap' | 'table';
    onViewChange: (view: 'map' | 'heatmap' | 'table') => void;
}

interface NavItemConfig {
    id: string;
    label: string;
    icon: React.ReactNode;
    children?: { id: string; label: string; icon: React.ReactNode }[];
}

const navItems: NavItemConfig[] = [
    {
        id: 'explore',
        label: 'Explore',
        icon: <Search className="w-4 h-4" />,
        children: [
            { id: 'map', label: 'Map View', icon: <Map className="w-4 h-4" /> },
            { id: 'heatmap', label: 'Heat Map', icon: <Flame className="w-4 h-4" /> },
        ],
    },
    {
        id: 'data',
        label: 'Data Sources',
        icon: <Database className="w-4 h-4" />,
    },
    {
        id: 'control',
        label: 'Control Panel',
        icon: <Settings className="w-4 h-4" />,
        children: [
            { id: 'devtools', label: 'Developer Tools', icon: <Wrench className="w-4 h-4" /> },
            { id: 'dashboard', label: 'Dashboard', icon: <BarChart3 className="w-4 h-4" /> },
            { id: 'modules', label: 'Modules', icon: <Package className="w-4 h-4" /> },
        ],
    },
];

export function Sidebar({ activeView, onViewChange }: SidebarProps) {
    const [expanded, setExpanded] = useState<Record<string, boolean>>({
        explore: true,
    });

    const toggleSection = (id: string) => {
        setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
    };

    return (
        <aside className="w-64 bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 border-r border-slate-800/50 flex flex-col h-full">
            {/* Logo */}
            <div className="px-5 py-5 border-b border-slate-800/50">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center shadow-lg shadow-blue-500/25">
                        <Sparkles className="w-5 h-5 text-white" />
                    </div>
                    <div>
                        <span className="text-lg font-semibold bg-gradient-to-r from-white to-slate-300 bg-clip-text text-transparent">
                            OneMap
                        </span>
                        <div className="text-[10px] text-slate-500 font-medium tracking-wider uppercase">
                        </div>
                    </div>
                </div>
            </div>

            {/* Tenant Selector */}
            <div className="px-3 py-3">
                <button className="w-full px-3 py-2.5 rounded-xl bg-slate-800/50 border border-slate-700/50 hover:border-slate-600/50 transition-all duration-200 group">
                    <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-white text-xs font-bold shadow-lg shadow-emerald-500/20">
                            DT
                        </div>
                        <div className="flex-1 text-left">
                            <div className="text-sm font-medium text-slate-200">Default Tenant</div>
                            <div className="text-xs text-slate-500">Enterprise Plan</div>
                        </div>
                        <ChevronDown className="w-4 h-4 text-slate-500 group-hover:text-slate-400 transition-colors" />
                    </div>
                </button>
            </div>

            {/* Navigation */}
            <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-1">
                {navItems.map((item) => (
                    <div key={item.id} className="space-y-1">
                        <button
                            onClick={() => toggleSection(item.id)}
                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition-all duration-200 group
                ${expanded[item.id]
                                    ? 'bg-slate-800/70 text-white'
                                    : 'text-slate-400 hover:text-white hover:bg-slate-800/40'
                                }`}
                        >
                            <span className={`transition-colors ${expanded[item.id] ? 'text-blue-400' : 'text-slate-500 group-hover:text-slate-400'}`}>
                                {item.icon}
                            </span>
                            <span className="flex-1 text-sm font-medium">{item.label}</span>
                            {(item.children || item.id === 'data') && (
                                <span className="text-slate-500">
                                    {expanded[item.id] ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                                </span>
                            )}
                        </button>

                        {/* Explore section with view toggles */}
                        {item.id === 'explore' && item.children && expanded[item.id] && (
                            <div className="ml-2 pl-4 border-l border-slate-800 space-y-1">
                                {item.children.map((child) => {
                                    const isActive =
                                        (child.id === 'map' && activeView === 'map') ||
                                        (child.id === 'heatmap' && activeView === 'heatmap');

                                    return (
                                        <button
                                            key={child.id}
                                            onClick={() => {
                                                if (child.id === 'map') onViewChange('map');
                                                if (child.id === 'heatmap') onViewChange('heatmap');
                                            }}
                                            className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-all duration-200
                        ${isActive
                                                    ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-lg shadow-blue-500/25'
                                                    : 'text-slate-400 hover:text-white hover:bg-slate-800/50'
                                                }`}
                                        >
                                            <span className={isActive ? 'text-white' : 'text-slate-500'}>{child.icon}</span>
                                            <span>{child.label}</span>
                                            {isActive && (
                                                <span className="ml-auto w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        )}

                        {/* Data section with DataSourcesPanel */}
                        {item.id === 'data' && expanded[item.id] && (
                            <div className="ml-2 pl-4 border-l border-slate-800 py-2">
                                <DataSourcesPanel />
                            </div>
                        )}

                        {/* Control Panel section with mixed active/coming-soon items */}
                        {item.id === 'control' && item.children && expanded[item.id] && (
                            <div className="ml-2 pl-4 border-l border-slate-800 space-y-1">
                                {item.children.map((child) => {
                                    const isActive = child.id === 'devtools';
                                    const isExpanded = expanded[`control-${child.id}`];

                                    return (
                                        <div key={child.id}>
                                            <button
                                                onClick={() => isActive && setExpanded(prev => ({ ...prev, [`control-${child.id}`]: !prev[`control-${child.id}`] }))}
                                                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-all ${
                                                    isActive
                                                        ? 'text-slate-300 hover:text-white hover:bg-slate-800/50 cursor-pointer'
                                                        : 'text-slate-500 cursor-default'
                                                }`}
                                            >
                                                <span className={isActive ? 'text-slate-400' : 'text-slate-600'}>{child.icon}</span>
                                                <span>{child.label}</span>
                                                {!isActive && (
                                                    <span className="ml-auto text-[10px] text-amber-500/70 font-medium uppercase tracking-wider">Soon</span>
                                                )}
                                                {isActive && (
                                                    <span className="ml-auto text-slate-500">
                                                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                                    </span>
                                                )}
                                            </button>
                                            {/* DevTools panel content */}
                                            {child.id === 'devtools' && isExpanded && (
                                                <div className="ml-2 pl-4 border-l border-slate-700/50 py-2 mt-1">
                                                    <DevToolsPanel />
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                ))}
            </nav>

            {/* User Profile */}
            <div className="p-3 border-t border-slate-800/50">
                <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-slate-800/30 hover:bg-slate-800/50 transition-all duration-200 cursor-pointer group">
                    <div className="relative">
                        <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center text-white text-sm font-bold shadow-lg shadow-violet-500/25">
                            SA
                        </div>
                        <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 bg-emerald-500 border-2 border-slate-900 rounded-full" />
                    </div>
                    <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-slate-200 truncate">System Admin</div>
                        <div className="text-xs text-slate-500 truncate">admin@domain.com</div>
                    </div>
                    <LogOut className="w-4 h-4 text-slate-600 group-hover:text-slate-400 transition-colors" />
                </div>
            </div>
        </aside>
    );
}
