import { useState, useEffect, useRef } from 'react';
import { Sidebar } from './components/layout/Sidebar';
import { RightPanel } from './components/layout/RightPanel';
import { HeaderBar } from './components/layout/HeaderBar';
import { MapView } from './components/map/MapView';
import { TimeSlider } from './components/timeline/TimeSlider';
import { StatsCards } from './components/stats/StatsCards';
import { DataTable } from './components/data/DataTable';
import { useThemeStore } from './store/theme';
import { useQueryClient } from '@tanstack/react-query';
import { API_BASE } from './config';

type ViewMode = 'map' | 'heatmap' | 'table';

function useApiHealth() {
  const [online, setOnline] = useState(true);
  const wasOffline = useRef(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    let mounted = true;
    const check = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout(10000) });
        if (mounted && res.ok) {
          if (wasOffline.current) {
            wasOffline.current = false;
            queryClient.invalidateQueries();
          }
          setOnline(true);
        } else if (mounted) {
          wasOffline.current = true;
          setOnline(false);
        }
      } catch {
        if (mounted) {
          wasOffline.current = true;
          setOnline(false);
        }
      }
    };
    check();
    const id = setInterval(check, 5000);
    return () => { mounted = false; clearInterval(id); };
  }, [queryClient]);

  return online;
}

function App() {
  const [activeView, setActiveView] = useState<ViewMode>('map');
  const [rightPanelOpen, setRightPanelOpen] = useState(true);
  const [showTable, setShowTable] = useState(false);
  const { theme } = useThemeStore();
  const apiOnline = useApiHealth();

  // Apply theme to document
  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light');
  }, [theme]);

  return (
    <div className={`flex h-screen w-screen overflow-hidden ${theme === 'light' ? 'bg-gray-100' : ''}`}>
      {/* Left Sidebar */}
      <Sidebar activeView={activeView} onViewChange={setActiveView} />

      {/* Main content area */}
      <div className="flex-1 flex flex-col relative">
        {/* Header Bar */}
        <HeaderBar showTable={showTable} onToggleView={setShowTable} />

        {/* Connection banner */}
        {!apiOnline && (
          <div className="flex items-center justify-center gap-2 px-4 py-2 bg-amber-500/90 text-black text-sm font-medium z-20">
            <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
              <line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
            Backend unavailable — reconnecting...
          </div>
        )}

        {/* Main view */}
        {showTable ? (
          <div className="flex-1 p-6 overflow-auto bg-slate-900 custom-scrollbar">
            <StatsCards className="mb-6" />
            <DataTable />
          </div>
        ) : (
          <div className="flex-1 relative">
            <MapView mode={activeView === 'heatmap' ? 'heatmap' : 'map'} />
            <TimeSlider />
          </div>
        )}
      </div>

      {/* Right Panel */}
      <RightPanel
        isOpen={rightPanelOpen}
        onToggle={() => setRightPanelOpen(!rightPanelOpen)}
      />
    </div>
  );
}

export default App;
