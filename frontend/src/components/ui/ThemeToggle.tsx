import { useThemeStore } from '../../store/theme';

export function ThemeToggle() {
    const { theme, toggleTheme } = useThemeStore();

    return (
        <button
            onClick={toggleTheme}
            className="w-10 h-10 rounded-lg bg-gray-800 hover:bg-gray-700 border border-gray-700 flex items-center justify-center transition-all duration-200 hover:scale-105"
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
        >
            <span className="text-lg">
                {theme === 'dark' ? '🌙' : '☀️'}
            </span>
        </button>
    );
}
