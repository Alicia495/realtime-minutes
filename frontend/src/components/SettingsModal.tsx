import { X, Settings } from 'lucide-react';
import { useState, useEffect } from 'react';

interface SettingsModalProps {
    onClose: () => void;
    settings: any; // Using the return type of useSettings hook
    devices: MediaDeviceInfo[];
}

export function SettingsModal({ onClose, settings, devices }: SettingsModalProps) {
    const [activeTab, setActiveTab] = useState<'basic' | 'ai' | 'prompt' | 'engine'>('basic');

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" onClick={onClose}></div>
            <div className="glass rounded-3xl p-0 max-w-2xl w-full z-10 animate-fade-in-up relative overflow-hidden flex flex-col max-h-[90vh]">
                {/* Modal Header */}
                <div className="p-6 border-b border-slate-200/60 flex justify-between items-center bg-white/30">
                    <h3 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                        <Settings className="w-5 h-5" />
                        設定
                    </h3>
                    <button onClick={onClose} className="p-2 rounded-full hover:bg-white/40 transition">
                        <X className="w-5 h-5 text-slate-500" />
                    </button>
                </div>

                <div className="flex flex-1 overflow-hidden">
                    {/* Sidebar Tabs */}
                    <div className="w-1/3 border-r border-slate-200/60 bg-white/20 p-2 space-y-1">
                        <button
                            onClick={() => setActiveTab('basic')}
                            className={`w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all ${activeTab === 'basic' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-600 hover:bg-white/40'}`}
                        >
                            基本設定
                        </button>
                        <button
                            onClick={() => setActiveTab('ai')}
                            className={`w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all ${activeTab === 'ai' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-600 hover:bg-white/40'}`}
                        >
                            AI/LLM設定
                        </button>
                        <button
                            onClick={() => setActiveTab('prompt')}
                            className={`w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all ${activeTab === 'prompt' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-600 hover:bg-white/40'}`}
                        >
                            プロンプト設定
                        </button>
                        <button
                            onClick={() => setActiveTab('engine')}
                            className={`w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all ${activeTab === 'engine' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-600 hover:bg-white/40'}`}
                        >
                            エンジン詳細
                        </button>
                    </div>

                    {/* Tab Content */}
                    <div className="flex-1 overflow-y-auto p-6 bg-white/10">
                        {activeTab === 'basic' && (
                            <div className="space-y-6">
                                <div>
                                    <label className="block text-sm font-bold text-slate-700 mb-2">マイクデバイス</label>
                                    <select
                                        value={settings.selectedDeviceId}
                                        onChange={(e) => settings.setSelectedDeviceId(e.target.value)}
                                        className="w-full bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all text-sm"
                                    >
                                        {devices.map(d => (
                                            <option key={d.deviceId} value={d.deviceId}>
                                                {d.label || `マイク (${d.deviceId.slice(0, 5)}...)`}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="flex items-center justify-between p-4 bg-white/40 border border-white/60 rounded-2xl shadow-sm">
                                    <div>
                                        <label className="block text-sm font-bold text-slate-800">AIによる補正</label>
                                        <p className="text-xs text-slate-500">認識した文章をAIで自動的に補正します</p>
                                    </div>
                                    <button
                                        onClick={() => settings.setEnableCorrection(!settings.enableCorrection)}
                                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 ${settings.enableCorrection ? 'bg-indigo-600' : 'bg-slate-300'}`}
                                    >
                                        <span
                                            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings.enableCorrection ? 'translate-x-6' : 'translate-x-1'}`}
                                        />
                                    </button>
                                </div>
                            </div>
                        )}

                        {activeTab === 'ai' && (
                            <div className="space-y-6">
                                <div>
                                    <label className="block text-sm font-bold text-slate-700 mb-2">Ollama API URL</label>
                                    <input
                                        type="text"
                                        value={settings.ollamaUrl}
                                        onChange={(e) => settings.setOllamaUrl(e.target.value)}
                                        className="w-full bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all text-sm"
                                        placeholder="http://localhost:11434"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-bold text-slate-700 mb-2">LiteLLM Model</label>
                                    <input
                                        type="text"
                                        value={settings.model}
                                        onChange={(e) => settings.setModel(e.target.value)}
                                        className="w-full bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all text-sm"
                                        placeholder="ollama/gemma2:27b"
                                    />
                                </div>
                            </div>
                        )}

                        {activeTab === 'prompt' && (
                            <div className="space-y-6">
                                <div>
                                    <label className="block text-sm font-bold text-slate-700 mb-2">補正プロンプト</label>
                                    <p className="text-xs text-slate-500 mb-2">システムが誤認識した部分を自然な日本語に修正するためのプロンプトです。</p>
                                    <textarea
                                        value={settings.correctionTemplate}
                                        onChange={(e) => settings.setCorrectionTemplate(e.target.value)}
                                        className="w-full h-32 bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all text-sm resize-none"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-bold text-slate-700 mb-2">議事録生成プロンプト</label>
                                    <p className="text-xs text-slate-500 mb-2">文字起こし結果全体から議事録を生成するためのプロンプトです。</p>
                                    <textarea
                                        value={settings.minutesTemplate}
                                        onChange={(e) => settings.setMinutesTemplate(e.target.value)}
                                        className="w-full h-48 bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all text-sm resize-none"
                                    />
                                </div>
                            </div>
                        )}

                        {activeTab === 'engine' && (
                            <div className="space-y-6">
                                <div>
                                    <label className="block text-sm font-bold text-slate-700 mb-2">Whisper: 言語</label>
                                    <select
                                        value={settings.whisperLanguage}
                                        onChange={(e) => settings.setWhisperLanguage(e.target.value)}
                                        className="w-full bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all text-sm"
                                    >
                                        <option value="ja">日本語 (ja)</option>
                                        <option value="en">英語 (en)</option>
                                        <option value="auto">自動検出 (auto)</option>
                                    </select>
                                </div>
                                <div>
                                    <label className="block text-sm font-bold text-slate-700 mb-2">Whisper: バッファトリミング秒数 (sec)</label>
                                    <input
                                        type="number"
                                        min="1"
                                        max="10"
                                        value={settings.whisperBufferTrimmingSec}
                                        onChange={(e) => settings.setWhisperBufferTrimmingSec(e.target.value)}
                                        className="w-full bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all text-sm"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm font-bold text-slate-700 mb-2">Whisper: バッファトリミングモード</label>
                                    <select
                                        value={settings.whisperBufferTrimming}
                                        onChange={(e) => settings.setWhisperBufferTrimming(e.target.value)}
                                        className="w-full bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all text-sm"
                                    >
                                        <option value="sentence">sentence (文末でトリム)</option>
                                        <option value="segment">segment (VADセグメントでトリム)</option>
                                        <option value="any">any (とにかく指定秒数でトリム)</option>
                                    </select>
                                </div>
                                <div className="flex items-center justify-between p-4 bg-white/40 border border-white/60 rounded-2xl shadow-sm">
                                    <div>
                                        <label className="block text-sm font-bold text-slate-800">話者分離 (Diarization)</label>
                                        <p className="text-xs text-slate-500">話者を識別して表示を分けます (リソース消費増)</p>
                                    </div>
                                    <button
                                        onClick={() => settings.setWhisperDiarization(!settings.whisperDiarization)}
                                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 ${settings.whisperDiarization ? 'bg-indigo-600' : 'bg-slate-300'}`}
                                    >
                                        <span
                                            className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${settings.whisperDiarization ? 'translate-x-6' : 'translate-x-1'}`}
                                        />
                                    </button>
                                </div>
                                <button
                                    onClick={async () => {
                                        const apiBase = `${window.location.protocol}//${window.location.host}`;
                                        try {
                                            const res = await fetch(`${apiBase}/api/config_whisper`, {
                                                method: 'POST',
                                                headers: { 'Content-Type': 'application/json' },
                                                body: JSON.stringify({
                                                    language: settings.whisperLanguage,
                                                    buffer_trimming_sec: settings.whisperBufferTrimmingSec.toString(),
                                                    buffer_trimming: settings.whisperBufferTrimming,
                                                    diarization: settings.whisperDiarization
                                                })
                                            });
                                            if (res.ok) {
                                                alert('Whisperの設定を適用しました。');
                                            } else {
                                                alert('Whisper設定の適用に失敗しました。');
                                            }
                                        } catch (e) {
                                            alert('通信エラーが発生しました。');
                                        }
                                    }}
                                    className="w-full px-4 py-2 bg-indigo-600 text-white rounded-xl shadow-sm hover:bg-indigo-700 transition"
                                >
                                    Whisper設定をサーバーに適用
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
