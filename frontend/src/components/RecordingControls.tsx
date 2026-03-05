import { Mic, MicOff, CheckCircle } from 'lucide-react';

interface RecordingControlsProps {
    isRecording: boolean;
    onToggleRecording: () => void;
    isDisabled: boolean;
    canGenerate: boolean;
    onGenerate: () => void;
}

export function RecordingControls({
    isRecording,
    onToggleRecording,
    isDisabled,
    canGenerate,
    onGenerate
}: RecordingControlsProps) {
    return (
        <div className="mt-6 flex justify-center gap-4">
            <button
                id="btn-toggle-recording"
                onClick={onToggleRecording}
                disabled={isDisabled}
                className={`flex items-center gap-2 px-6 py-3 rounded-full font-medium transition-all duration-300 shadow-lg disabled:opacity-50 disabled:cursor-not-allowed ${isRecording
                    ? 'bg-red-500/90 text-white hover:bg-red-600'
                    : 'bg-indigo-600/90 text-white hover:bg-indigo-700'
                    }`}
            >
                {isRecording ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                {isRecording ? '録音停止' : '録音開始'}
            </button>
            <button
                id="btn-generate-realtime"
                onClick={onGenerate}
                disabled={!canGenerate}
                className="flex items-center gap-2 px-6 py-3 rounded-full font-medium bg-white/60 text-indigo-700 hover:bg-white/80 transition-all duration-300 shadow-sm border border-white/40 disabled:opacity-50 disabled:cursor-not-allowed"
            >
                <CheckCircle className="w-5 h-5" />
                議事録を生成
            </button>
        </div>
    );
}
