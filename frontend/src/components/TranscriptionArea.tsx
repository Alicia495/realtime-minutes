import { Mic } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { TranscriptionLine } from './TranscriptionLine';

interface TranscriptionAreaProps {
    mode: 'realtime' | 'file';
    transcripts: any[];
    currentPartialTranscript: string;
    bufferDiarization?: string;
    remainingTimeTranscription?: number;
    remainingTimeDiarization?: number;
    isRecording: boolean;
    volume: number;
    activeWsEngine: string | null;
    currentLoadedEngine: string | null;
}

export function TranscriptionArea({
    mode,
    transcripts,
    currentPartialTranscript,
    bufferDiarization,
    remainingTimeTranscription,
    remainingTimeDiarization,
    isRecording,
    volume,
    activeWsEngine,
    currentLoadedEngine
}: TranscriptionAreaProps) {

    const containerRef = useRef<HTMLDivElement>(null);

    // Auto-scroll logic
    useEffect(() => {
        if (containerRef.current) {
            // Check if user is near bottom before auto-scrolling
            const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
            const isNearBottom = scrollHeight - scrollTop - clientHeight < 100;
            
            if (isNearBottom) {
                containerRef.current.scrollTop = scrollHeight;
            }
        }
    }, [transcripts, currentPartialTranscript, bufferDiarization]);

    return (
        <div className="flex-1 flex flex-col min-h-0 relative">
            {/* Visualizer (realtime only) */}
            <div className="absolute top-0 right-0 p-2 flex justify-end pointer-events-none z-10">
                {mode === 'realtime' && isRecording && (
                    <div className="flex items-center gap-3">
                        <span className="text-xs font-semibold text-indigo-500 bg-white/50 px-3 py-1 rounded-full shadow-sm backdrop-blur">Listening</span>
                        <div className="w-12 h-12 rounded-full bg-gradient-to-r from-blue-500 to-purple-500 flex items-center justify-center relative shadow-lg">
                            <div
                                className="absolute rounded-full bg-indigo-400 opacity-40 transition-transform duration-75 ease-out"
                                style={{ width: '100%', height: '100%', transform: `scale(${1 + (volume / 50)})` }}
                            ></div>
                            <Mic className="w-5 h-5 text-white z-10" />
                        </div>
                    </div>
                )}
            </div>

            <h2 className="text-xl font-semibold mb-4 text-slate-700 flex items-center gap-2">
                {mode === 'realtime' ? 'リアルタイム文字起こし' : 'ファイルから文字起こし'}
                {mode === 'realtime' && isRecording && <span className="flex w-3 h-3 bg-red-500 rounded-full animate-pulse ml-2" title="録音中"></span>}
                {mode === 'realtime' && activeWsEngine && (
                    <span className="ml-auto text-xs font-medium px-3 py-1 bg-indigo-100 text-indigo-700 rounded-full border border-indigo-200 shadow-sm animate-fade-in-up">
                        処理中モデル: {activeWsEngine === 'moonshine' ? 'Moonshine' : 'Whisper'}
                    </span>
                )}
                {mode === 'file' && currentLoadedEngine && (
                    <span className="ml-auto text-xs font-medium px-3 py-1 bg-indigo-100 text-indigo-700 rounded-full border border-indigo-200 shadow-sm">
                        対象モデル: {currentLoadedEngine === 'moonshine' ? 'Moonshine' : 'Whisper'}
                    </span>
                )}
            </h2>

            {/* Transcript Scrolling Area */}
            <div ref={containerRef} className="flex-1 overflow-y-auto pr-2 space-y-4">
                {transcripts.length === 0 && !currentPartialTranscript ? (
                    <p className="text-slate-400 italic">
                        {mode === 'realtime'
                            ? 'マイクをオンにして話し始めると、ここに表示されます。'
                            : '音声ファイルをアップロードして文字起こしを実行してください。'}
                    </p>
                ) : (
                    <>
                        {transcripts.map((t, idx) => {
                            const isLast = idx === transcripts.length - 1;
                            const text = typeof t === 'string' ? t : (t.text || '');
                            
                            // Map transcript object fields to props
                            return (
                                <TranscriptionLine
                                    key={idx}
                                    text={text}
                                    speaker={t.speaker}
                                    start={t.start}
                                    end={t.end}
                                    detected_language={t.detected_language}
                                    translation={t.translation}
                                    isLast={isLast}
                                    buffer_transcription={currentPartialTranscript}
                                    buffer_diarization={bufferDiarization}
                                    remaining_time_transcription={remainingTimeTranscription}
                                    remaining_time_diarization={remainingTimeDiarization}
                                    isFinalizing={false} // Assuming false for realtime stream, logic could be refined
                                    is_correcting={t.is_correcting}
                                    is_corrected={t.is_corrected}
                                />
                            );
                        })}
                        
                        {/* If there are no confirmed transcripts but there is a partial one (start of speech) */}
                        {transcripts.length === 0 && currentPartialTranscript && (
                            <TranscriptionLine
                                text=""
                                isLast={true}
                                buffer_transcription={currentPartialTranscript}
                                buffer_diarization={bufferDiarization}
                                remaining_time_transcription={remainingTimeTranscription}
                                remaining_time_diarization={remainingTimeDiarization}
                                isFinalizing={false}
                            />
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
