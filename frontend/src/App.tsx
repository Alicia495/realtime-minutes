import { useState, useEffect, useRef } from 'react';
import { Mic, MicOff, Settings, CheckCircle } from 'lucide-react';

export default function App() {
  const [isRecording, setIsRecording] = useState(false);
  const [transcripts, setTranscripts] = useState<string[]>([]);
  const [currentPartialTranscript, setCurrentPartialTranscript] = useState('');
  const [minutes, setMinutes] = useState('会議の議事録がここに生成されます...');
  const [showSettings, setShowSettings] = useState(false);

  // Settings State
  const [ollamaUrl, setOllamaUrl] = useState('http://localhost:11434');
  const [model, setModel] = useState('translategemma:12b');
  const [template, setTemplate] = useState('以下のテキストの内容を要約し、議事録の形式でまとめてください。\n\n{text}');
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');

  // Visualizer State
  const [volume, setVolume] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const animationRef = useRef<number | null>(null);

  const endOfTranscriptRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Scroll to bottom of transcript when it updates, but not on initial load
    if (transcripts.length > 0 || currentPartialTranscript) {
      endOfTranscriptRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [transcripts, currentPartialTranscript]);

  useEffect(() => {
    // Initialize WebSocket
    wsRef.current = new WebSocket('ws://localhost:8000/ws/audio');

    wsRef.current.onmessage = (event) => {
      const data = JSON.parse(event.data);

      // WhisperLiveKit FrontData format
      if (data.lines !== undefined) {
        // Extract text from each confirmed line segment
        const confirmedLines = data.lines
          .filter((line: any) => line.text)
          .map((line: any) => line.text);
        setTranscripts(confirmedLines);
      }
      if (data.buffer_transcription !== undefined) {
        setCurrentPartialTranscript(data.buffer_transcription || '');
      }
    };

    // Get devices
    const getDevices = async () => {
      try {
        await navigator.mediaDevices.getUserMedia({ audio: true }); // trigger permission
        const devices = await navigator.mediaDevices.enumerateDevices();
        const audioDevices = devices.filter(d => d.kind === 'audioinput');
        setDevices(audioDevices);
        if (audioDevices.length > 0 && !selectedDeviceId) {
          setSelectedDeviceId(audioDevices[0].deviceId);
        }
      } catch (err) {
        console.error("Failed to enumerate devices", err);
      }
    };
    getDevices();

    return () => {
      wsRef.current?.close();
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, []);

  const startRecording = async () => {
    try {
      const constraints = {
        audio: selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : true
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;

      // Setup Audio Capture via ScriptProcessor for raw PCM
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      audioContextRef.current = audioContext;
      const source = audioContext.createMediaStreamSource(stream);

      // Setup Visualizer
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Uint8Array(bufferLength);

      const updateVolume = () => {
        analyser.getByteFrequencyData(dataArray);
        let sum = 0;
        for (let i = 0; i < bufferLength; i++) {
          sum += dataArray[i];
        }
        const average = sum / bufferLength;
        setVolume(Math.min(100, Math.floor((average / 150) * 100)));
        animationRef.current = requestAnimationFrame(updateVolume);
      };
      updateVolume();

      // Setup PCM extraction
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = (e) => {
        const inputData = e.inputBuffer.getChannelData(0);
        const pcmData = new Int16Array(inputData.length);
        for (let i = 0; i < inputData.length; i++) {
          // Convert float [-1, 1] to Int16
          pcmData[i] = Math.max(-32768, Math.min(32767, inputData[i] * 32768));
        }
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(pcmData.buffer);
        }
      };

      source.connect(processor);

      // Connect to a silent gain node to prevent Chrome from pausing the script processor
      const gainNode = audioContext.createGain();
      gainNode.gain.value = 0;
      processor.connect(gainNode);
      gainNode.connect(audioContext.destination);

      setIsRecording(true);
    } catch (err) {
      console.error("Error accessing microphone:", err);
      alert("マイクへのアクセスに失敗しました。");
    }
  };

  const stopRecording = () => {
    if (isRecording) {
      streamRef.current?.getTracks().forEach(track => track.stop());
      if (audioContextRef.current) audioContextRef.current.close();
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
      setIsRecording(false);
      setVolume(0);
    }
  };

  const toggleRecording = () => {
    if (isRecording) {
      stopRecording();
    } else {
      startRecording();
    }
  };

  const generateMinutes = async () => {
    const combinedText = transcripts.join('\n');
    if (!combinedText) return;

    try {
      setMinutes('生成中...');
      const response = await fetch('http://localhost:8000/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: combinedText,
          ollama_url: ollamaUrl,
          model: model,
          template: template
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

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-4 md:p-8 flex flex-col font-sans relative overflow-x-hidden">

      {/* Decorative blurred background shapes */}
      <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-blue-400 rounded-full mix-blend-multiply filter blur-[120px] opacity-60 animate-blob"></div>
      <div className="absolute top-[20%] right-[-10%] w-[40%] h-[40%] bg-purple-400 rounded-full mix-blend-multiply filter blur-[120px] opacity-60 animate-blob animation-delay-2000"></div>
      <div className="absolute bottom-[-20%] left-[20%] w-[40%] h-[40%] bg-pink-400 rounded-full mix-blend-multiply filter blur-[120px] opacity-60 animate-blob animation-delay-4000"></div>

      {/* Header */}
      <header className="flex justify-between items-center mb-8 z-10">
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

      {/* Main Content Area */}
      <main className="flex-1 grid grid-cols-1 lg:grid-cols-2 gap-8 z-10 w-full max-w-7xl mx-auto pt-4 pb-12">

        {/* Transcription Section */}
        <section className="glass rounded-3xl p-6 flex flex-col h-[70vh] relative overflow-hidden">
          <div className="absolute top-0 right-0 p-6 flex justify-end pointer-events-none">
            {/* Visualizer UI */}
            {isRecording && (
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-indigo-500 bg-white/50 px-3 py-1 rounded-full shadow-sm backdrop-blur">Listening</span>
                <div className="w-12 h-12 rounded-full bg-gradient-to-r from-blue-500 to-purple-500 flex items-center justify-center relative shadow-lg">
                  {/* Pulsing ring based on volume */}
                  <div
                    className="absolute rounded-full bg-indigo-400 opacity-40 transition-transform duration-75 ease-out"
                    style={{
                      width: '100%', height: '100%',
                      transform: `scale(${1 + (volume / 50)})`
                    }}
                  ></div>
                  <Mic className="w-5 h-5 text-white z-10" />
                </div>
              </div>
            )}
          </div>
          <h2 className="text-xl font-semibold mb-4 text-slate-700 flex items-center gap-2">
            リアルタイム文字起こし
            {isRecording && <span className="flex w-3 h-3 bg-red-500 rounded-full animate-pulse ml-2" title="録音中"></span>}
          </h2>
          <div className="flex-1 overflow-y-auto pr-2 space-y-4">
            {transcripts.length === 0 && !currentPartialTranscript ? (
              <p className="text-slate-400 italic">マイクをオンにして話し始めると、ここに表示されます。</p>
            ) : (
              transcripts.map((t, idx) => (
                <div key={idx} className="bg-white/40 p-3 rounded-xl shadow-sm text-slate-800 text-sm md:text-base animate-fade-in-up">
                  {t}
                </div>
              ))
            )}

            {/* Partial / Intermediate Transcript */}
            {currentPartialTranscript && (
              <div className="bg-slate-100/40 border border-slate-200/50 p-3 rounded-xl text-slate-500 italic text-sm md:text-base animate-pulse shadow-sm">
                {currentPartialTranscript}
              </div>
            )}
            <div ref={endOfTranscriptRef} />
          </div>

          {/* Controls */}
          <div className="mt-6 flex justify-center gap-4">
            <button
              onClick={toggleRecording}
              className={`flex items-center gap-2 px-6 py-3 rounded-full font-medium transition-all duration-300 shadow-lg ${isRecording
                ? 'bg-red-500/90 text-white hover:bg-red-600'
                : 'bg-indigo-600/90 text-white hover:bg-indigo-700'
                }`}
            >
              {isRecording ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              {isRecording ? '録音停止' : '録音開始'}
            </button>
            <button
              onClick={generateMinutes}
              className="flex items-center gap-2 px-6 py-3 rounded-full font-medium bg-white/60 text-indigo-700 hover:bg-white/80 transition-all duration-300 shadow-sm border border-white/40"
            >
              <CheckCircle className="w-5 h-5" />
              議事録を生成
            </button>
          </div>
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

      {/* Settings Modal (Glassmorphism overlap) */}
      {showSettings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/20 backdrop-blur-sm" onClick={() => setShowSettings(false)}></div>
          <div className="glass rounded-3xl p-8 max-w-lg w-full z-10 animate-fade-in-up relative">
            <h3 className="text-2xl font-semibold mb-6 text-slate-800">設定</h3>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">マイクデバイス</label>
                <select
                  value={selectedDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  className="w-full bg-white/50 border border-white/60 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-indigo-300"
                >
                  {devices.map(d => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `マイク (${d.deviceId.slice(0, 5)}...)`}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Ollama API URL</label>
                <input
                  type="text"
                  value={ollamaUrl}
                  onChange={(e) => setOllamaUrl(e.target.value)}
                  className="w-full bg-white/50 border border-white/60 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-indigo-300"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">LiteLLM Model (e.g. ollama/translategemma:12b)</label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="w-full bg-white/50 border border-white/60 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-indigo-300"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">議事録テンプレート</label>
                <textarea
                  value={template}
                  onChange={(e) => setTemplate(e.target.value)}
                  className="w-full bg-white/50 border border-white/60 rounded-lg p-2.5 outline-none focus:ring-2 focus:ring-indigo-300 h-32 resize-none"
                />
              </div>
            </div>

            <div className="mt-8 flex justify-end">
              <button
                onClick={() => setShowSettings(false)}
                className="px-6 py-2.5 bg-indigo-600 text-white rounded-xl shadow hover:bg-indigo-700 transition"
              >
                保存して閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Animation Keyframes inline style tag limit fix */}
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
