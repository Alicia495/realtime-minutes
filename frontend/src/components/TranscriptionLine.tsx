import React, { memo } from 'react';
import { Mic, Globe, Clock } from 'lucide-react';

interface TranscriptionLineProps {
    text: string;
    speaker?: number;
    start?: number;
    end?: number;
    detected_language?: string;
    translation?: string;
    isFinalizing?: boolean;
    buffer_diarization?: string;
    buffer_transcription?: string;
    buffer_translation?: string;
    remaining_time_diarization?: number;
    remaining_time_transcription?: number;
    isLast: boolean;
    is_correcting?: boolean;
    is_corrected?: boolean;
}

// Helper to format numbers
const fmt1 = (x: number | undefined) => {
    if (x === undefined) return '';
    const n = Number(x);
    return Number.isFinite(n) ? n.toFixed(1) : x;
};

export const TranscriptionLine = memo(({
    text,
    speaker,
    start,
    end,
    detected_language,
    translation,
    isFinalizing,
    buffer_diarization,
    buffer_transcription,
    buffer_translation,
    remaining_time_diarization,
    remaining_time_transcription,
    isLast,
    is_correcting,
    is_corrected
}: TranscriptionLineProps) => {

    // Format time info
    const timeInfo = (start !== undefined && end !== undefined)
        ? `${fmt1(start)} - ${fmt1(end)}`
        : '';

    // Render Speaker Label
    let speakerLabel = null;
    if (speaker === -2) {
        // Silence
        speakerLabel = (
            <span className="inline-flex items-center gap-1 text-slate-400 text-xs font-mono bg-slate-100 px-2 py-0.5 rounded mr-2">
                <Mic className="w-3 h-3" />
                <span className="opacity-70">{timeInfo}</span>
            </span>
        );
    } else if (speaker === 0 && !isFinalizing) {
        // Loading / Diarization pending
        speakerLabel = (
            <span className="inline-flex items-center gap-1 text-indigo-500 text-xs font-medium bg-indigo-50 px-2 py-0.5 rounded animate-pulse mr-2">
                <span className="w-2 h-2 bg-indigo-500 rounded-full animate-bounce"></span>
                <span>{fmt1(remaining_time_diarization)}s analyzing...</span>
            </span>
        );
    } else if (speaker !== undefined && speaker !== 0) {
        // Identified Speaker
        speakerLabel = (
            <span className="inline-flex items-center gap-2 mr-2 mb-1">
                <span className="inline-flex items-center gap-1 bg-white border border-slate-200 text-slate-700 text-xs font-semibold px-2 py-0.5 rounded shadow-sm">
                    <Mic className="w-3 h-3 text-indigo-500" />
                    <span>Speaker {speaker}</span>
                </span>
                {timeInfo && <span className="text-slate-400 text-xs font-mono">{timeInfo}</span>}
                {detected_language && (
                    <span className="inline-flex items-center gap-1 text-slate-500 text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                        <Globe className="w-3 h-3" />
                        {detected_language}
                    </span>
                )}
            </span>
        );
    }

    // Lag indicators (only for last line)
    let lagIndicators = null;
    if (isLast && !isFinalizing && speaker !== -2) {
        lagIndicators = (
            <div className="flex gap-2 mt-1 text-xs text-slate-400">
                {remaining_time_transcription && remaining_time_transcription > 0 ? (
                    <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 animate-spin-slow" />
                        Trans: {fmt1(remaining_time_transcription)}s
                    </span>
                ) : null}
                {remaining_time_diarization && remaining_time_diarization > 0 ? (
                    <span className="flex items-center gap-1">
                        <Clock className="w-3 h-3 animate-spin-slow" />
                        Diar: {fmt1(remaining_time_diarization)}s
                    </span>
                ) : null}
            </div>
        );
    }


    // Construct the main text content
    let content = text || "";
    
    // Append buffers if this is the last line
    if (isLast) {
        if (buffer_diarization) {
            content += (content && buffer_diarization ? " " : "") + buffer_diarization;
        }
        if (buffer_transcription) {
            content += (content && buffer_transcription ? " " : "") + buffer_transcription;
        }
    }

    // Translation content
    let translationContent = translation || "";
    if (isLast && buffer_translation) {
         translationContent += translationContent ? ` ${buffer_translation}` : buffer_translation;
    }

    // Helper to determine speaker color style
    const getSpeakerStyle = (spk?: number) => {
        if (spk === undefined || spk < 0) return 'bg-white/60 border-white/50';
        // Simple consistent color mapping based on speaker ID
        const styles = [
            'bg-blue-50/80 border-blue-100',
            'bg-emerald-50/80 border-emerald-100',
            'bg-orange-50/80 border-orange-100',
            'bg-purple-50/80 border-purple-100',
            'bg-pink-50/80 border-pink-100',
            'bg-cyan-50/80 border-cyan-100',
        ];
        return styles[spk % styles.length];
    };

    // Style classes based on status and speaker
    let baseStyle = 'bg-white/60 border-white/50';
    
    if (is_correcting) {
        baseStyle = 'bg-yellow-50/60 border-yellow-100';
    } else if (is_corrected) {
        baseStyle = 'bg-green-50/60 border-green-100';
    } else if (speaker !== undefined && speaker >= 0) {
        baseStyle = getSpeakerStyle(speaker);
    }

    const containerClasses = `
        p-3 rounded-xl shadow-sm text-slate-800 text-sm md:text-base transition-all duration-300 relative border
        ${baseStyle}
    `;

    // If no content and no speaker label (rare), render nothing
    if (!content && !speakerLabel) return null;

    return (
        <div className={containerClasses}>
            {speakerLabel && <div className="mb-1">{speakerLabel}</div>}
            
            <div className="relative leading-relaxed">
                {content}
                
                {/* Visual indicators for buffer parts could be added here if we parsed the string structure, 
                    but simplistic concatenation is often enough */}
                
                {is_correcting && (
                    <span className="absolute -top-1 -right-1 flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-yellow-400 opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-yellow-500"></span>
                    </span>
                )}
                {is_corrected && (
                    <span className="absolute top-0 right-0 text-xs text-green-500 animate-fade-in-up" title="Corrected">✨</span>
                )}
            </div>

            {translationContent && (
                <div className="mt-2 pt-2 border-t border-slate-100/50 text-slate-600 text-sm flex gap-2 items-start">
                    <Globe className="w-4 h-4 mt-0.5 text-indigo-400 flex-shrink-0" />
                    <span>{translationContent}</span>
                </div>
            )}

            {lagIndicators}
        </div>
    );
}, (prevProps, nextProps) => {
    // Custom comparison for memo
    // We only re-render if:
    // 1. The text content changed
    // 2. It became the last line (or stopped being the last)
    // 3. Buffer contents changed (only matters if it is the last line)
    // 4. Status flags changed (correcting/corrected)
    // 5. Time/Speaker info changed
    
    if (prevProps.isLast !== nextProps.isLast) return false;
    if (prevProps.text !== nextProps.text) return false;
    if (prevProps.translation !== nextProps.translation) return false;
    if (prevProps.is_correcting !== nextProps.is_correcting) return false;
    if (prevProps.is_corrected !== nextProps.is_corrected) return false;
    
    // If it's the last line, check buffers and lags
    if (nextProps.isLast) {
        if (prevProps.buffer_transcription !== nextProps.buffer_transcription) return false;
        if (prevProps.buffer_diarization !== nextProps.buffer_diarization) return false;
        if (prevProps.buffer_translation !== nextProps.buffer_translation) return false;
        if (prevProps.remaining_time_transcription !== nextProps.remaining_time_transcription) return false;
        if (prevProps.remaining_time_diarization !== nextProps.remaining_time_diarization) return false;
        if (prevProps.isFinalizing !== nextProps.isFinalizing) return false;
    }

    // Static metadata check
    if (prevProps.speaker !== nextProps.speaker) return false;
    if (prevProps.start !== nextProps.start) return false;
    if (prevProps.end !== nextProps.end) return false;
    if (prevProps.detected_language !== nextProps.detected_language) return false;

    return true;
});
