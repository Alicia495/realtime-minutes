import { CheckCircle } from 'lucide-react';

interface ModelSelectorProps {
    selectedEngine: 'moonshine' | 'whisper';
    setSelectedEngine: (engine: 'moonshine' | 'whisper') => void;
    isModelLoaded: boolean;
    isLoadingModel: boolean;
    currentLoadedEngine: string | null;
    onLoadModel: () => void;
    isDisabled: boolean;
}

export function ModelSelector({
    selectedEngine,
    setSelectedEngine,
    isModelLoaded,
    isLoadingModel,
    currentLoadedEngine,
    onLoadModel,
    isDisabled
}: ModelSelectorProps) {
    return (
        <div className="z-10 w-full max-w-7xl mx-auto mb-6 flex flex-wrap gap-4 items-center justify-between glass p-4 rounded-2xl shadow-sm">
            <div className="flex items-center gap-4">
                <label className="text-sm font-semibold text-slate-700">エンジン:</label>
                <select
                    value={selectedEngine}
                    onChange={(e) => setSelectedEngine(e.target.value as 'moonshine' | 'whisper')}
                    disabled={isDisabled || isLoadingModel}
                    className="bg-white/60 border border-slate-200 text-slate-700 text-sm rounded-xl px-4 py-2 focus:ring-2 focus:ring-indigo-300 outline-none transition-all"
                >
                    <option value="moonshine">Moonshine Voice (軽量・高速)</option>
                    <option value="whisper">Whisper v3-large (高精度)</option>
                </select>
            </div>

            <div className="flex items-center gap-3">
                {isModelLoaded && currentLoadedEngine === selectedEngine && (
                    <span className="text-sm text-green-600 font-medium flex items-center gap-1 bg-green-50/50 px-3 py-1 rounded-full"><CheckCircle className="w-4 h-4" /> 準備完了</span>
                )}
                <button
                    onClick={onLoadModel}
                    disabled={isLoadingModel || (isModelLoaded && currentLoadedEngine === selectedEngine) || isDisabled}
                    className="px-5 py-2 rounded-xl text-sm font-medium transition-all shadow-sm border flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed bg-indigo-600 text-white hover:bg-indigo-700 border-indigo-700"
                >
                    {isLoadingModel ? (
                        <>
                            <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                            </svg>
                            ロード中...
                        </>
                    ) : "モデルをロード"}
                </button>
            </div>
        </div>
    );
}
