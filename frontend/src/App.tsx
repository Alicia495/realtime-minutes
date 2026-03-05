import { useState, useEffect } from 'react';
import { Mic, Upload } from 'lucide-react';

import { useSettings } from './hooks/useSettings';
import { useAudioRecorder } from './hooks/useAudioRecorder';
import { useTranscriptionWebSocket } from './hooks/useTranscriptionWebSocket';

import { Header } from './components/Header';
import { ModelSelector } from './components/ModelSelector';
import { TranscriptionArea } from './components/TranscriptionArea';
import { RecordingControls } from './components/RecordingControls';
import { FileUploadArea } from './components/FileUploadArea';
import { MinutesArea } from './components/MinutesArea';
import { SettingsModal } from './components/SettingsModal';

type Mode = 'realtime' | 'file';

export default function App() {
  const [mode, setMode] = useState<Mode>('realtime');
  const [showSettings, setShowSettings] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);

  const [isModelLoaded, setIsModelLoaded] = useState(false);
  const [isLoadingModel, setIsLoadingModel] = useState(false);
  const [currentLoadedEngine, setCurrentLoadedEngine] = useState<string | null>(null);

  const [minutes, setMinutes] = useState('会議の議事録がここに生成されます...');
  const [isGeneratingMinutes, setIsGeneratingMinutes] = useState(false);

  // File states
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeError, setTranscribeError] = useState('');

  const settings = useSettings();

  const {
    transcripts,
    currentPartialTranscript,
    bufferDiarization,
    remainingTimeTranscription,
    remainingTimeDiarization,
    activeWsEngine,
    connectWebSocket,
    disconnectWebSocket,
    sendAudioData,
    setTranscripts,
    setCurrentPartialTranscript,
    resetTranscripts
  } = useTranscriptionWebSocket({
    ollamaUrl: settings.ollamaUrl,
    model: settings.model,
    correctionTemplate: settings.correctionTemplate,
    enableCorrection: settings.enableCorrection
  }, false); // isRecording is passed below through useEffect dependency instead for cleaner start/stop flow

  const { isRecording, volume, startRecording, stopRecording } = useAudioRecorder({
    onAudioData: sendAudioData,
    selectedDeviceId: settings.selectedDeviceId
  });

  // Fetch devices
  useEffect(() => {
    const getDevices = async () => {
      try {
        await navigator.mediaDevices.getUserMedia({ audio: true });
        const devs = await navigator.mediaDevices.enumerateDevices();
        const audioDevices = devs.filter(d => d.kind === 'audioinput');
        setDevices(audioDevices);
        if (audioDevices.length > 0 && !settings.selectedDeviceId) {
          settings.setSelectedDeviceId(audioDevices[0].deviceId);
        }
      } catch (err) {
        console.error('Failed to enumerate devices', err);
      }
    };
    getDevices();
  }, []);

  // Check currently loaded model on mount
  useEffect(() => {
    const checkCurrentModel = async () => {
      try {
        const apiBase = `${window.location.protocol}//${window.location.host}`;
        const response = await fetch(`${apiBase}/api/status`);
        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data = await response.json();
        if (data.current_engine) {
          setCurrentLoadedEngine(data.current_engine);
          settings.setSelectedEngine(data.current_engine as 'moonshine' | 'whisper');
          setIsModelLoaded(true);
        }
      } catch (err) {
        console.error('Failed to check current model', err);
      }
    };
    checkCurrentModel();
  }, []);


  const handleLoadModel = async () => {
    setIsLoadingModel(true);
    try {
      const apiBase = `${window.location.protocol}//${window.location.host}`;
      const response = await fetch(`${apiBase}/api/load_model`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engine: settings.selectedEngine })
      });
      const data = await response.json();
      if (response.ok && data.status === 'success') {
        setIsModelLoaded(true);
        setCurrentLoadedEngine(settings.selectedEngine);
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

  const toggleRecording = async () => {
    if (isRecording) {
      stopRecording();
      disconnectWebSocket();
    } else {
      try {
        await connectWebSocket();
        await startRecording();
      } catch (e) {
        console.error(e);
      }
    }
  };


  const generateMinutes = async () => {
    const combinedText = transcripts.map(t => t.text || t).join('\n');
    if (!combinedText) return;

    try {
      setIsGeneratingMinutes(true);
      const apiBase = `${window.location.protocol}//${window.location.host}`;
      const response = await fetch(`${apiBase}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: combinedText,
          ollama_url: settings.ollamaUrl,
          model: settings.model,
          minutes_template: settings.minutesTemplate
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
    } finally {
      setIsGeneratingMinutes(false);
    }
  };


  const handleTranscribeFile = async () => {
    if (!uploadFile) return;
    setIsTranscribing(true);
    setTranscribeError('');
    resetTranscripts();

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

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-4 md:p-8 flex flex-col font-sans relative overflow-x-hidden">

      {/* Decorative blurred background shapes */}
      <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-blue-400 rounded-full mix-blend-multiply filter blur-[120px] opacity-60 animate-blob"></div>
      <div className="absolute top-[20%] right-[-10%] w-[40%] h-[40%] bg-purple-400 rounded-full mix-blend-multiply filter blur-[120px] opacity-60 animate-blob animation-delay-2000"></div>
      <div className="absolute bottom-[-20%] left-[20%] w-[40%] h-[40%] bg-pink-400 rounded-full mix-blend-multiply filter blur-[120px] opacity-60 animate-blob animation-delay-4000"></div>

      <Header onOpenSettings={() => setShowSettings(true)} />

      <ModelSelector
        selectedEngine={settings.selectedEngine}
        setSelectedEngine={(engine) => {
          settings.setSelectedEngine(engine);
          setIsModelLoaded(engine === currentLoadedEngine);
        }}
        isModelLoaded={isModelLoaded}
        isLoadingModel={isLoadingModel}
        currentLoadedEngine={currentLoadedEngine}
        onLoadModel={handleLoadModel}
        isDisabled={isRecording || isTranscribing}
      />

      <main className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-8 z-10 w-full max-w-7xl mx-auto pb-12">
        <section className="glass rounded-3xl p-6 flex flex-col h-[70vh] relative overflow-hidden">

          <div className="flex gap-2 mb-5">
            <button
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

          <TranscriptionArea
            mode={mode}
            transcripts={transcripts}
            currentPartialTranscript={currentPartialTranscript}
            bufferDiarization={bufferDiarization}
            remainingTimeTranscription={remainingTimeTranscription}
            remainingTimeDiarization={remainingTimeDiarization}
            isRecording={isRecording}
            volume={volume}
            activeWsEngine={activeWsEngine}
            currentLoadedEngine={currentLoadedEngine}
          />

          {mode === 'realtime' && (
            <RecordingControls
              isRecording={isRecording}
              onToggleRecording={toggleRecording}
              isDisabled={!isModelLoaded || isLoadingModel}
              canGenerate={transcripts.length > 0}
              onGenerate={generateMinutes}
            />
          )}

          {mode === 'file' && (
            <FileUploadArea
              uploadFile={uploadFile}
              isTranscribing={isTranscribing}
              isModelLoaded={isModelLoaded}
              isLoadingModel={isLoadingModel}
              transcribeError={transcribeError}
              onFileSelect={setUploadFile}
              onClearFile={() => setUploadFile(null)}
              onTranscribe={handleTranscribeFile}
              canGenerate={transcripts.length > 0}
              onGenerate={generateMinutes}
            />
          )}
        </section>

        <MinutesArea
          minutes={minutes}
          setMinutes={setMinutes}
          isGenerating={isGeneratingMinutes}
        />
      </main>

      {showSettings && (
        <SettingsModal
          onClose={() => setShowSettings(false)}
          settings={settings}
          devices={devices}
        />
      )}
    </div>
  );
}
