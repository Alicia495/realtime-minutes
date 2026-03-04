import { useState, useEffect, useRef } from 'react';
import { Mic, MicOff, Settings, CheckCircle, Upload, FileAudio, X } from 'lucide-react';

type Mode = 'realtime' | 'file';

function useLocalStorage<T>(key: string, initialValue: T): [T, (value: T | ((val: T) => T)) => void] {
  const [storedValue, setStoredValue] = useState<T>(() => {
    try {
      const item = window.localStorage.getItem(key);
      return item ? JSON.parse(item) : initialValue;
    } catch (error) {
      console.warn(error);
      return initialValue;
    }
  });

  const setValue = (value: T | ((val: T) => T)) => {
    try {
      const valueToStore = value instanceof Function ? value(storedValue) : value;
      setStoredValue(valueToStore);
      window.localStorage.setItem(key, JSON.stringify(valueToStore));
    } catch (error) {
      console.warn(error);
    }
  };

  return [storedValue, setValue];
}

export default function App() {
  const [mode, setMode] = useState<Mode>('realtime');
  const [isRecording, setIsRecording] = useState(false);
  const [transcripts, setTranscripts] = useState<any[]>([]);
  const [currentPartialTranscript, setCurrentPartialTranscript] = useState('');
  const [minutes, setMinutes] = useState('会議の議事録がここに生成されます...');
  const [showSettings, setShowSettings] = useState(false);
  const [enableCorrection, setEnableCorrection] = useLocalStorage('enableCorrection', false);
  const [activeSettingsTab, setActiveSettingsTab] = useState<'basic' | 'ai' | 'prompt' | 'engine'>('basic');

  // Engine State
  const [selectedEngine, setSelectedEngine] = useLocalStorage<'moonshine' | 'whisper'>('selectedEngine', 'moonshine');
  const [isModelLoaded, setIsModelLoaded] = useState(false);
  const [isLoadingModel, setIsLoadingModel] = useState(false);
  const [currentLoadedEngine, setCurrentLoadedEngine] = useState<string | null>(null);
  const [activeWsEngine, setActiveWsEngine] = useState<string | null>(null);

  // Settings State
  const [ollamaUrl, setOllamaUrl] = useLocalStorage('ollamaUrl', 'http://localhost:11434');
  const [model, setModel] = useLocalStorage('model', 'ollama/gemma3:27b');
  const [correctionTemplate, setCorrectionTemplate] = useLocalStorage('correctionTemplate', `以下のテキストは音声認識システムによって書き起こされたものです。
一部に同音異義語の誤変換や、聞き間違いが含まれている可能性があります。
文脈から正しい単語を推測し、文章を自然な日本語に補正してください。
※補正後の文章のみを出力し、説明などは含めないでください。

【テキスト】
{text}`);
  const [minutesTemplate, setMinutesTemplate] = useLocalStorage('minutesTemplate', `以下のテキストの内容を要約し、議事録の形式でまとめてください。

【テキスト】
{text}`);

  // Whisper Config State
  const [whisperLanguage, setWhisperLanguage] = useLocalStorage('whisperLanguage', 'ja');
  const [whisperBufferTrimmingSec, setWhisperBufferTrimmingSec] = useLocalStorage('whisperBufferTrimmingSec', '3');
  const [whisperBufferTrimming, setWhisperBufferTrimming] = useLocalStorage('whisperBufferTrimming', 'segment');

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useLocalStorage<string>('selectedDeviceId', '');

  // Visualizer State
  const [volume, setVolume] = useState(0);

  // File Upload State
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeError, setTranscribeError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationRef = useRef<number | null>(null);

  const transcriptContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (transcriptContainerRef.current) {
      transcriptContainerRef.current.scrollTop = transcriptContainerRef.current.scrollHeight;
    }
  }, [transcripts, currentPartialTranscript]);

  useEffect(() => {

    const getDevices = async () => {
      try {
        await navigator.mediaDevices.getUserMedia({ audio: true });
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioDevices = devices.filter(d => d.kind === 'audioinput');
        setDevices(audioDevices);
        if (audioDevices.length > 0 && !selectedDeviceId) {
          setSelectedDeviceId(audioDevices[0].deviceId);
        }
      } catch (err) {
        console.error('Failed to enumerate devices', err);
      }
    };
    getDevices();

    // Check currently loaded model
    const checkCurrentModel = async () => {
      try {
        const apiBase = `${window.location.protocol}//${window.location.host}`;
        const response = await fetch(`${apiBase}/api/status`);
        const data = await response.json();
        if (data.current_engine) {
          setCurrentLoadedEngine(data.current_engine);
          setSelectedEngine(data.current_engine as 'moonshine' | 'whisper');
          setIsModelLoaded(true);
        }
      } catch (err) {
        console.error('Failed to check current model', err);
      }
    };
    checkCurrentModel();

    return () => {
      wsRef.current?.close();
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, []);

  // Send config when starting recording or when config changes
  useEffect(() => {
    if (wsRef.current?.readyState === WebSocket.OPEN && isRecording) {
      wsRef.current.send(JSON.stringify({
        type: "client_config",
        ollamaUrl,
        model,
        correctionTemplate,
        enableCorrection
      }));
    }
  }, [isRecording, ollamaUrl, model, correctionTemplate, enableCorrection]);

  const startRecording = async () => {
    try {
      const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProtocol}//${window.location.host}/ws/audio`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      await new Promise<void>((resolve, reject) => {
        ws.onopen = () => resolve();
        ws.onerror = (e) => reject(e);
      });

      ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        if (data.type === 'error') {
          alert('エラー: ' + data.message);
          stopRecording();
          return;
        }
        if (data.lines !== undefined) {
          setTranscripts(data.lines);
        }
        if (data.buffer_transcription !== undefined) {
          setCurrentPartialTranscript(data.buffer_transcription || '');
        }
        if (data.engine) {
          setActiveWsEngine(data.engine);
        }
      };

      const constraints = {
        audio: selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : true
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      audioContextRef.current = audioContext;
      const source = audioContext.createMediaStreamSource(stream);

      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      const updateVolume = () => {
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < bufferLength; i++) sum += dataArray[i];
        const average = sum / bufferLength;
        setVolume(Math.min(100, Math.floor((average / 150) * 100)));
        animationRef.current = requestAnimationFrame(updateVolume);
      };
      updateVolume();

      // AudioWorklet initialization
      const workletCode = `
      class AudioProcessor extends AudioWorkletProcessor {
        constructor() {
          super();
          this.bufferSize = 4096;
          this.buffer = new Int16Array(this.bufferSize);
          this.offset = 0;
        }
        process(inputs, outputs, parameters) {
          const input = inputs[0];
          if (input && input.length > 0) {
            const channelData = input[0];
            for (let i = 0; i < channelData.length; i++) {
              this.buffer[this.offset++] = Math.max(-32768, Math.min(32767, channelData[i] * 32768));
              if (this.offset >= this.bufferSize) {
                const pcmData = new Int16Array(this.buffer);
                this.port.postMessage(pcmData.buffer);
                this.offset = 0;
              }
            }
          }
          return true;
        }
      }
      registerProcessor('audio-processor', AudioProcessor);
      `;
      const blob = new Blob([workletCode], { type: 'application/javascript' });
      const workletUrl = URL.createObjectURL(blob);
      await audioContext.audioWorklet.addModule(workletUrl);

      const workletNode = new AudioWorkletNode(audioContext, 'audio-processor');
      workletNode.port.onmessage = (e) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(e.data);
        }
      };

      source.connect(workletNode);
      const gainNode = audioContext.createGain();
      gainNode.gain.value = 0;
      workletNode.connect(gainNode);
      gainNode.connect(audioContext.destination);

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({
          type: "client_config",
          ollamaUrl,
          model,
          correctionTemplate,
          enableCorrection
        }));
      }

      setIsRecording(true);
      setActiveWsEngine(null);
    } catch (err) {
      console.error('Error tracking:', err);
      // Don't alert here unconditionally, error may be just user rejection
    }
  };

  const loadModel = async () => {
    setIsLoadingModel(true);
    try {
      const apiBase = `${window.location.protocol}//${window.location.host}`;
      const response = await fetch(`${apiBase}/api/load_model`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: selectedEngine })
      });
      const data = await response.json();
      if (response.ok && data.status === 'success') {
        setIsModelLoaded(true);
        setCurrentLoadedEngine(selectedEngine);
      } else {
        alert(`モデルのロードに失敗しました: ${data.message || data.detail}`);
      }
    } catch (e) {
      console.error(e);
      alert('通信エラーが発生しました。');
    } finally {
      setIsLoadingModel(false);
    }
  };

  const stopRecording = () => {
    if (isRecording) {
      streamRef.current?.getTracks().forEach(track => track.stop());
      if (audioContextRef.current) audioContextRef.current.close();
      if (animationRef.current) cancelAnimationFrame(animationRef.current);

      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }

      setIsRecording(false);
      setVolume(0);
      setActiveWsEngine(null);
    }
  };

  const toggleRecording = () => {
    if (isRecording) stopRecording();
    else startRecording();
  };

  const generateMinutes = async () => {
    const combinedText = transcripts.map(t => t.text || t).join('\n');
    if (!combinedText) return;

    try {
      setMinutes('生成中...');
      const apiBase = `${window.location.protocol}//${window.location.host}`;
      const response = await fetch(`${apiBase}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: combinedText,
          ollama_url: ollamaUrl,
          model: model,
          minutes_template: minutesTemplate
        })
      });
      const data = await response.json();
      if (data.status === 'success') {
        setMinutes(data.minutes);
      } else {
        setMinutes('エラー: ' + data.message);
      }
    } catch (e) {
      console.error(e);
      setMinutes('通信エラーが発生しました。');
    }
  };

  // ---- File Upload Handlers ----
  const handleFileSelect = (file: File) => {
    setUploadFile(file);
    setTranscribeError('');
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => setIsDragging(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFileSelect(file);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) handleFileSelect(file);
  };

  const transcribeFile = async () => {
    if (!uploadFile) return;
    setIsTranscribing(true);
    setTranscribeError('');
    setTranscripts([]);
    setCurrentPartialTranscript('');

    try {
      const formData = new FormData();
      formData.append('file', uploadFile);

      const apiBase = `${window.location.protocol}//${window.location.host}`;
      const response = await fetch(`${apiBase}/api/transcribe`, {
        method: 'POST',
        body: formData,
      });

      const data = await response.json();
      if (!response.ok) {
        setTranscribeError(data.detail || '文字起こしに失敗しました。');
        return;
      }
      if (data.status === 'success') {
        setTranscripts(data.transcript);
      } else {
        setTranscribeError('文字起こしに失敗しました。');
      }
    } catch (e) {
      console.error(e);
      setTranscribeError('通信エラーが発生しました。');
    } finally {
      setIsTranscribing(false);
    }
  };

  const clearFile = () => {
    setUploadFile(null);
    setTranscribeError('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-4 md:p-8 flex flex-col font-sans relative overflow-x-hidden">

      {/* Decorative blurred background shapes */}
      <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-blue-400 rounded-full mix-blend-multiply filter blur-[120px] opacity-60 animate-blob"></div>
      <div className="absolute top-[20%] right-[-10%] w-[40%] h-[40%] bg-purple-400 rounded-full mix-blend-multiply filter blur-[120px] opacity-60 animate-blob animation-delay-2000"></div>
      <div className="absolute bottom-[-20%] left-[20%] w-[40%] h-[40%] bg-pink-400 rounded-full mix-blend-multiply filter blur-[120px] opacity-60 animate-blob animation-delay-4000"></div>

      {/* Header */}
      <header className="flex justify-between items-center mb-6 z-10 w-full max-w-7xl mx-auto pl-4">
        <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-blue-600 to-indigo-600">
          Real-time Minutes
        </h1>
        <button
          onClick={() => setShowSettings(true)}
          className="p-2 rounded-full glass hover:bg-white/50 transition-all duration-300 shadow-sm"
        >
          <Settings className="w-6 h-6 text-slate-600" />
        </button>
      </header>

      {/* Model Loader Top Bar */}
      <div className="z-10 w-full max-w-7xl mx-auto mb-6 flex flex-wrap gap-4 items-center justify-between glass p-4 rounded-2xl shadow-sm">
        <div className="flex items-center gap-4">
          <label className="text-sm font-semibold text-slate-700">エンジン:</label>
          <select
            value={selectedEngine}
            onChange={(e) => {
              setSelectedEngine(e.target.value as 'moonshine' | 'whisper');
              if (e.target.value !== currentLoadedEngine) {
                setIsModelLoaded(false);
              } else {
                setIsModelLoaded(true);
              }
            }}
            disabled={isLoadingModel || isRecording || isTranscribing}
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
            onClick={loadModel}
            disabled={isLoadingModel || (isModelLoaded && currentLoadedEngine === selectedEngine) || isRecording || isTranscribing}
            className="px-5 py-2 rounded-xl text-sm font-medium transition-all shadow-sm border flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed
              bg-indigo-600 text-white hover:bg-indigo-700 border-indigo-700"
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

      {/* Main Content Area */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-8 z-10 w-full max-w-7xl mx-auto pb-12">

        {/* Transcription Section */}
        <section className="glass rounded-3xl p-6 flex flex-col h-[70vh] relative overflow-hidden">

          {/* Visualizer (realtime only) */}
          <div className="absolute top-0 right-0 p-6 flex justify-end pointer-events-none">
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

          {/* Mode Tabs */}
          <div className="flex gap-2 mb-5">
            <button
              id="tab-realtime"
              onClick={() => setMode('realtime')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium transition-all duration-200 ${mode === 'realtime'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'bg-white/40 text-slate-600 hover:bg-white/60'
                }`}
            >
              <Mic className="w-4 h-4" />
              リアルタイム録音
            </button>
            <button
              id="tab-file"
              onClick={() => setMode('file')}
              className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium transition-all duration-200 ${mode === 'file'
                ? 'bg-indigo-600 text-white shadow-md'
                : 'bg-white/40 text-slate-600 hover:bg-white/60'
                }`}
            >
              <Upload className="w-4 h-4" />
              ファイルアップロード
            </button>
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

          {/* Transcript Area */}
          <div
            ref={transcriptContainerRef}
            className="flex-1 overflow-y-auto pr-2 space-y-4"
          >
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
                  const text = t.text || t;
                  return (
                    <div key={idx} className={`bg-white/40 p-3 rounded-xl shadow-sm text-slate-800 text-sm md:text-base animate-fade-in-up transition-colors duration-500 relative ${t.is_correcting ? 'opacity-60 bg-yellow-50/40' : (t.is_corrected ? 'bg-green-50/40' : '')}`}>
                      {text}
                      {isLast && currentPartialTranscript && (
                        <span className="text-slate-400 italic ml-1 opacity-70">
                          {currentPartialTranscript}
                        </span>
                      )}
                      {t.is_correcting && <span className="absolute top-2 right-2 flex w-2 h-2 bg-yellow-400 rounded-full animate-pulse" title="補正中..."></span>}
                      {t.is_corrected && <span className="absolute top-2 right-2 text-xs text-green-500 animate-fade-in-up" title="補正完了">✨</span>}
                    </div>
                  );
                })}
                {transcripts.length === 0 && currentPartialTranscript && (
                  <div className="bg-white/40 p-3 rounded-xl shadow-sm text-slate-800 text-sm md:text-base animate-fade-in-up relative">
                    <span className="text-slate-400 italic opacity-70">
                      {currentPartialTranscript}
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Controls - Realtime Mode */}
          {mode === 'realtime' && (
            <div className="mt-6 flex justify-center gap-4">
              <button
                id="btn-toggle-recording"
                onClick={toggleRecording}
                disabled={!isModelLoaded || isLoadingModel}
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
                onClick={generateMinutes}
                disabled={transcripts.length === 0}
                className="flex items-center gap-2 px-6 py-3 rounded-full font-medium bg-white/60 text-indigo-700 hover:bg-white/80 transition-all duration-300 shadow-sm border border-white/40 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <CheckCircle className="w-5 h-5" />
                議事録を生成
              </button>
            </div>
          )}

          {/* Controls - File Upload Mode */}
          {mode === 'file' && (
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
                    onClick={clearFile}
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
              <div className="flex gap-3 justify-center">
                <button
                  id="btn-transcribe"
                  onClick={transcribeFile}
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
                <button
                  id="btn-generate-file"
                  onClick={generateMinutes}
                  disabled={transcripts.length === 0}
                  className="flex items-center gap-2 px-6 py-3 rounded-full font-medium bg-white/60 text-indigo-700 hover:bg-white/80 transition-all duration-300 shadow-sm border border-white/40 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <CheckCircle className="w-5 h-5" />
                  議事録を生成
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Minutes Generation Section */}
        <section className="glass rounded-3xl p-6 flex flex-col h-[70vh]">
          <h2 className="text-xl font-semibold mb-4 text-slate-700">自動生成議事録</h2>
          <textarea
            className="flex-1 w-full bg-white/40 rounded-xl p-4 resize-none outline-none focus:ring-2 focus:ring-indigo-300 transition-shadow text-slate-800"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
          />
        </section>

      </main>

      {/* Settings Modal */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" onClick={() => setShowSettings(false)}></div>
          <div className="glass rounded-3xl p-0 max-w-2xl w-full z-10 animate-fade-in-up relative overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="p-6 border-b border-slate-200/60 flex justify-between items-center bg-white/30">
              <h3 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                <Settings className="w-5 h-5" />
                設定
              </h3>
              <button onClick={() => setShowSettings(false)} className="p-2 rounded-full hover:bg-white/40 transition">
                <X className="w-5 h-5 text-slate-500" />
              </button>
            </div>

            <div className="flex flex-1 overflow-hidden">
              {/* Sidebar Tabs */}
              <div className="w-1/3 border-r border-slate-200/60 bg-white/20 p-2 space-y-1">
                <button
                  onClick={() => setActiveSettingsTab('basic')}
                  className={`w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all ${activeSettingsTab === 'basic' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-600 hover:bg-white/40'}`}
                >
                  基本設定
                </button>
                <button
                  onClick={() => setActiveSettingsTab('ai')}
                  className={`w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all ${activeSettingsTab === 'ai' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-600 hover:bg-white/40'}`}
                >
                  AI/LLM設定
                </button>
                <button
                  onClick={() => setActiveSettingsTab('prompt')}
                  className={`w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all ${activeSettingsTab === 'prompt' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-600 hover:bg-white/40'}`}
                >
                  プロンプト設定
                </button>
                <button
                  onClick={() => setActiveSettingsTab('engine')}
                  className={`w-full text-left px-4 py-3 rounded-xl text-sm font-medium transition-all ${activeSettingsTab === 'engine' ? 'bg-indigo-600 text-white shadow-md' : 'text-slate-600 hover:bg-white/40'}`}
                >
                  エンジン詳細
                </button>
              </div>

              {/* Tab Content */}
              <div className="flex-1 overflow-y-auto p-6 bg-white/10">
                {activeSettingsTab === 'basic' && (
                  <div className="space-y-6">
                    <div>
                      <label className="block text-sm font-bold text-slate-700 mb-2">マイクデバイス</label>
                      <select
                        value={selectedDeviceId}
                        onChange={(e) => setSelectedDeviceId(e.target.value)}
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
                        onClick={() => setEnableCorrection(!enableCorrection)}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 ${enableCorrection ? 'bg-indigo-600' : 'bg-slate-300'}`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${enableCorrection ? 'translate-x-6' : 'translate-x-1'}`}
                        />
                      </button>
                    </div>
                  </div>
                )}

                {activeSettingsTab === 'ai' && (
                  <div className="space-y-6">
                    <div>
                      <label className="block text-sm font-bold text-slate-700 mb-2">Ollama API URL</label>
                      <input
                        type="text"
                        value={ollamaUrl}
                        onChange={(e) => setOllamaUrl(e.target.value)}
                        className="w-full bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all text-sm"
                        placeholder="http://localhost:11434"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-slate-700 mb-2">LiteLLM Model</label>
                      <input
                        type="text"
                        value={model}
                        onChange={(e) => setModel(e.target.value)}
                        className="w-full bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all text-sm"
                        placeholder="ollama/gemma3:27b"
                      />
                    </div>
                  </div>
                )}

                {activeSettingsTab === 'prompt' && (
                  <div className="space-y-6">
                    <div>
                      <label className="block text-sm font-bold text-slate-700 mb-2">リアルタイム補正用プロンプト</label>
                      <textarea
                        value={correctionTemplate}
                        onChange={(e) => setCorrectionTemplate(e.target.value)}
                        className="w-full bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all h-40 resize-none text-xs leading-relaxed"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-bold text-slate-700 mb-2">議事録生成用プロンプト</label>
                      <textarea
                        value={minutesTemplate}
                        onChange={(e) => setMinutesTemplate(e.target.value)}
                        className="w-full bg-white/60 border border-white/80 rounded-xl p-3 outline-none focus:ring-2 focus:ring-indigo-300 shadow-sm transition-all h-40 resize-none text-xs leading-relaxed"
                      />
                    </div>
                  </div>
                )}

                {activeSettingsTab === 'engine' && (
                  <div className="space-y-6">
                    <div className="p-4 bg-indigo-50/50 rounded-2xl border border-indigo-100/50">
                      <h4 className="text-xs font-bold text-indigo-700 uppercase tracking-wider mb-4">Whisper 専用設定</h4>
                      <div className="space-y-4">
                        <div>
                          <label className="block text-xs font-bold text-slate-600 mb-1">Language</label>
                          <input
                            type="text"
                            value={whisperLanguage}
                            onChange={(e) => setWhisperLanguage(e.target.value)}
                            className="w-full bg-white/80 border border-white rounded-lg p-2 outline-none focus:ring-2 focus:ring-indigo-200 text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-slate-600 mb-1">Buffer Trimming Mode</label>
                          <select
                            value={whisperBufferTrimming}
                            onChange={(e) => setWhisperBufferTrimming(e.target.value)}
                            className="w-full bg-white/80 border border-white rounded-lg p-2 outline-none focus:ring-2 focus:ring-indigo-200 text-sm"
                          >
                            <option value="segment">segment</option>
                            <option value="sentence">sentence</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-slate-600 mb-1">Buffer Trimming Sec</label>
                          <input
                            type="number"
                            value={whisperBufferTrimmingSec}
                            onChange={(e) => setWhisperBufferTrimmingSec(e.target.value)}
                            className="w-full bg-white/80 border border-white rounded-lg p-2 outline-none focus:ring-2 focus:ring-indigo-200 text-sm"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-6 border-t border-slate-200/60 flex justify-end bg-white/30">
              <button
                onClick={async () => {
                  try {
                    const apiBase = `${window.location.protocol}//${window.location.host}`;
                    await fetch(`${apiBase}/api/config_whisper`, {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        language: whisperLanguage,
                        buffer_trimming_sec: whisperBufferTrimmingSec,
                        buffer_trimming: whisperBufferTrimming
                      })
                    });
                  } catch (e) {
                    console.error("Failed to save whisper config:", e);
                  }
                  setShowSettings(false);
                }}
                className="px-8 py-3 bg-indigo-600 text-white rounded-2xl font-bold shadow-lg hover:bg-indigo-700 transition-all hover:scale-[1.02] active:scale-[0.98]"
              >
                保存して閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      <style dangerouslySetInnerHTML={{
        __html: `
        @keyframes fade-in-up {
          0% { opacity: 0; transform: translateY(10px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        .animate-fade-in-up {
          animation: fade-in-up 0.4s ease-out forwards;
        }
        @keyframes blob {
          0% { transform: translate(0px, 0px) scale(1); }
          33% { transform: translate(30px, -50px) scale(1.1); }
          66% { transform: translate(-20px, 20px) scale(0.9); }
          100% { transform: translate(0px, 0px) scale(1); }
        }
        .animate-blob {
          animation: blob 7s infinite alternate ease-in-out;
        }
        .animation-delay-2000 {
          animation-delay: 2s;
        }
        .animation-delay-4000 {
          animation-delay: 4s;
        }
      `}} />
    </div>
  );
}
