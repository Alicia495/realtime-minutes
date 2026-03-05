import { useState, useRef, useCallback, useEffect } from 'react';

interface WebSocketConfig {
    ollamaUrl: string;
    model: string;
    correctionTemplate: string;
    enableCorrection: boolean;
}

export function useTranscriptionWebSocket(config: WebSocketConfig, isRecording: boolean) {
    const [transcripts, setTranscripts] = useState<any[]>([]);
    const [currentPartialTranscript, setCurrentPartialTranscript] = useState('');
    const [bufferDiarization, setBufferDiarization] = useState('');
    const [remainingTimeTranscription, setRemainingTimeTranscription] = useState(0);
    const [remainingTimeDiarization, setRemainingTimeDiarization] = useState(0);

    const [activeWsEngine, setActiveWsEngine] = useState<string | null>(null);
    const wsRef = useRef<WebSocket | null>(null);

    // Send config when starting recording or when config changes
    useEffect(() => {
        if (wsRef.current?.readyState === WebSocket.OPEN && isRecording) {
            wsRef.current.send(JSON.stringify({
                type: "client_config",
                ...config
            }));
        }
    }, [isRecording, config.ollamaUrl, config.model, config.correctionTemplate, config.enableCorrection]);


    const connectWebSocket = useCallback(async () => {
        return new Promise<void>((resolve, reject) => {
            const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
            const wsUrl = `${wsProtocol}//${window.location.host}/ws/audio`;
            const ws = new WebSocket(wsUrl);
            wsRef.current = ws;

            ws.onopen = () => {
                if (wsRef.current?.readyState === WebSocket.OPEN) {
                    wsRef.current.send(JSON.stringify({
                        type: "client_config",
                        ...config
                    }));
                }
                resolve();
            };
            ws.onerror = (e) => reject(e);

            ws.onmessage = (event) => {
                const start = performance.now();
                const dataSize = event.data.length;
                
                const data = JSON.parse(event.data);
                
                // Debug log
                // console.log(`[WS] Received ${data.type}: ${dataSize} bytes. Parse time: ${(performance.now() - start).toFixed(2)}ms`);

                if (data.type === 'error') {
                    alert('エラー: ' + data.message);
                    disconnectWebSocket();
                    return;
                }

                if (data.type === 'line_add') {
                    if (data.line) {
                        setTranscripts(prev => [...prev, data.line]);
                    }
                } else if (data.type === 'line_update') {
                    if (data.line && typeof data.index === 'number') {
                        setTranscripts(prev => {
                            const next = [...prev];
                            if (data.index >= 0 && data.index < next.length) {
                                next[data.index] = data.line;
                            }
                            return next;
                        });
                    }
                } else if (data.type === 'buffer_update') {
                    if (data.buffer_transcription !== undefined) {
                        setCurrentPartialTranscript(data.buffer_transcription || '');
                    }
                    if (data.buffer_diarization !== undefined) {
                        setBufferDiarization(data.buffer_diarization || '');
                    }
                    if (data.remaining_time_transcription !== undefined) {
                        setRemainingTimeTranscription(data.remaining_time_transcription);
                    }
                    if (data.remaining_time_diarization !== undefined) {
                        setRemainingTimeDiarization(data.remaining_time_diarization);
                    }
                } else {
                    // Fallback / legacy support (if any full sync messages are sent)
                    if (data.lines !== undefined) {
                        setTranscripts(data.lines);
                    }
                    if (data.buffer_transcription !== undefined) {
                        setCurrentPartialTranscript(data.buffer_transcription || '');
                    }
                }
                
                if (data.engine) {
                    setActiveWsEngine(data.engine);
                }
            };

            ws.onclose = () => {
                // Cleanup on close if needed
                setActiveWsEngine(null);
            };
        });
    }, [config]);

    const disconnectWebSocket = useCallback(() => {
        if (wsRef.current) {
            wsRef.current.close();
            wsRef.current = null;
        }
        setActiveWsEngine(null);
    }, []);

    const sendAudioData = useCallback((data: ArrayBuffer) => {
        if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(data);
        }
    }, []);

    const resetTranscripts = useCallback(() => {
        setTranscripts([]);
        setCurrentPartialTranscript('');
        setBufferDiarization('');
        setRemainingTimeTranscription(0);
        setRemainingTimeDiarization(0);
    }, []);

    return {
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
    };
}
