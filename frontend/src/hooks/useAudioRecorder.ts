import { useState, useRef, useCallback } from 'react';

interface UseAudioRecorderProps {
    onAudioData: (data: ArrayBuffer) => void;
    selectedDeviceId: string;
}

export function useAudioRecorder({ onAudioData, selectedDeviceId }: UseAudioRecorderProps) {
    const [isRecording, setIsRecording] = useState(false);
    const [volume, setVolume] = useState(0);

    const audioContextRef = useRef<AudioContext | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const animationRef = useRef<number | null>(null);

    const startRecording = useCallback(async () => {
        try {
            const constraints = {
                audio: selectedDeviceId ? { deviceId: { ideal: selectedDeviceId } } : true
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
                onAudioData(e.data);
            };

            source.connect(workletNode);
            const gainNode = audioContext.createGain();
            gainNode.gain.value = 0;
            workletNode.connect(gainNode);
            gainNode.connect(audioContext.destination);

            setIsRecording(true);
        } catch (err) {
            console.error('Error starting audio recording:', err);
        }
    }, [selectedDeviceId, onAudioData]);

    const stopRecording = useCallback(() => {
        if (isRecording) {
            if (streamRef.current) {
                streamRef.current.getTracks().forEach(track => {
                    track.stop();
                });
                streamRef.current = null;
            }
            if (audioContextRef.current) {
                audioContextRef.current.close().catch(console.error);
                audioContextRef.current = null;
            }
            if (animationRef.current) {
                cancelAnimationFrame(animationRef.current);
                animationRef.current = null;
            }

            setIsRecording(false);
            setVolume(0);
        }
    }, [isRecording]);

    return {
        isRecording,
        volume,
        startRecording,
        stopRecording
    };
}
