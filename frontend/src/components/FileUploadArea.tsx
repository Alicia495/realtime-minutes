import { FileAudio, X } from 'lucide-react';
import { useRef, useState } from 'react';

interface FileUploadAreaProps {
    uploadFile: File | null;
    isTranscribing: boolean;
    isModelLoaded: boolean;
    isLoadingModel: boolean;
    transcribeError: string;
    onFileSelect: (file: File) => void;
    onClearFile: () => void;
    onTranscribe: () => void;
    canGenerate: boolean;
    onGenerate: () => void;
}

export function FileUploadArea({
    uploadFile,
    isTranscribing,
    isModelLoaded,
    isLoadingModel,
    transcribeError,
    onFileSelect,
    onClearFile,
    onTranscribe,
    canGenerate,
    onGenerate
}: FileUploadAreaProps) {
    const [isDragging, setIsDragging] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(true);
    };

    const handleDragLeave = () => setIsDragging(false);

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setIsDragging(false);
        const file = e.dataTransfer.files[0];
        if (file) onFileSelect(file);
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            onFileSelect(file);
            // Reset input value so the same file can be selected again if cleared
            if (fileInputRef.current) {
                fileInputRef.current.value = '';
            }
        }
    };

    const formatFileSize = (bytes: number) => {
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    };

    return (
        <div className="mt-4 flex flex-col gap-3">
            {/* Drop Zone */}
            {!uploadFile ? (
                <div
                    id="drop-zone"
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                    className={`border-2 border-dashed rounded-2xl p-6 flex flex-col items-center justify-center gap-2 cursor-pointer transition-all duration-200 ${isDragging
                        ? 'border-indigo-400 bg-indigo-50/60 scale-[1.01]'
                        : 'border-slate-300/60 bg-white/20 hover:border-indigo-300 hover:bg-white/30'
                        }`}
                >
                    <FileAudio className="w-10 h-10 text-indigo-400" />
                    <p className="text-sm font-medium text-slate-600">クリックまたはドラッグ＆ドロップ</p>
                    <p className="text-xs text-slate-400">MP3, WAV, M4A, MP4, FLAC など対応</p>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="audio/*,video/*"
                        className="hidden"
                        onChange={handleInputChange}
                        id="file-input"
                    />
                </div>
            ) : (
                <div className="bg-white/40 rounded-2xl p-4 flex items-center gap-3">
                    <FileAudio className="w-8 h-8 text-indigo-500 shrink-0" />
                    <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-slate-700 truncate">{uploadFile.name}</p>
                        <p className="text-xs text-slate-400">{formatFileSize(uploadFile.size)}</p>
                    </div>
                    <button
                        onClick={onClearFile}
                        className="p-1 rounded-full hover:bg-slate-200/50 transition"
                        title="ファイルを削除"
                    >
                        <X className="w-4 h-4 text-slate-500" />
                    </button>
                </div>
            )}

            {/* Error */}
            {transcribeError && (
                <p className="text-xs text-red-500 bg-red-50/60 rounded-xl px-3 py-2">{transcribeError}</p>
            )}

            {/* Action Buttons */}
            <div className="flex gap-3 justify-center mt-3">
                <button
                    id="btn-transcribe"
                    onClick={onTranscribe}
                    disabled={!uploadFile || isTranscribing || !isModelLoaded || isLoadingModel}
                    className="flex items-center gap-2 px-6 py-3 rounded-full font-medium bg-indigo-600/90 text-white hover:bg-indigo-700 transition-all duration-300 shadow-lg disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    {isTranscribing ? (
                        <>
                            <svg className="w-5 h-5 animate-spin" fill="none" viewBox="0 0 24 24">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                            </svg>
                            文字起こし中...
                        </>
                    ) : (
                        <>
                            <FileAudio className="w-5 h-5" />
                            文字起こし実行
                        </>
                    )}
                </button>
                {/*
        <button
          id="btn-generate-file"
          onClick={onGenerate}
          disabled={!canGenerate}
          className="flex items-center gap-2 px-6 py-3 rounded-full font-medium bg-white/60 text-indigo-700 hover:bg-white/80 transition-all duration-300 shadow-sm border border-white/40 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <CheckCircle className="w-5 h-5" />
          議事録を生成
        </button>
        */}
            </div>
        </div>
    );
}
