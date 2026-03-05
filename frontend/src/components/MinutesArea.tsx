import React from 'react';

interface MinutesAreaProps {
    minutes: string;
    setMinutes: (value: string) => void;
    isGenerating: boolean;
}

export function MinutesArea({ minutes, setMinutes, isGenerating }: MinutesAreaProps) {
    return (
        <section className="glass rounded-3xl p-6 flex flex-col h-[70vh]">
            <h2 className="text-xl font-semibold mb-4 text-slate-700 flex items-center justify-between">
                <span>自動生成議事録</span>
                {isGenerating && (
                    <span className="text-sm font-medium text-indigo-600 flex items-center gap-2">
                        <svg className="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                        </svg>
                        生成中...
                    </span>
                )}
            </h2>
            <textarea
                className="flex-1 w-full bg-white/40 rounded-xl p-4 resize-none outline-none focus:ring-2 focus:ring-indigo-300 transition-shadow text-slate-800"
                value={minutes}
                onChange={(e) => setMinutes(e.target.value)}
                readOnly={isGenerating}
            />
        </section>
    );
}
