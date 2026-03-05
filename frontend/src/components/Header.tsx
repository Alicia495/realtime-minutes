import { Settings } from 'lucide-react';

interface HeaderProps {
    onOpenSettings: () => void;
}

export function Header({ onOpenSettings }: HeaderProps) {
    return (
        <header className="flex justify-between items-center mb-6 z-10 w-full max-w-7xl mx-auto pl-4">
            <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-indigo-600">
                Real-time Minutes
            </h1>
            <button
                onClick={onOpenSettings}
                className="p-2 rounded-full glass hover:bg-white/50 transition-all duration-300 shadow-sm"
            >
                <Settings className="w-6 h-6 text-slate-600" />
            </button>
        </header>
    );
}
