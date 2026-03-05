import { useLocalStorage } from './useLocalStorage';

export function useSettings() {
    const [enableCorrection, setEnableCorrection] = useLocalStorage('enableCorrection', false);
    const [selectedEngine, setSelectedEngine] = useLocalStorage<'moonshine' | 'whisper'>('selectedEngine', 'moonshine');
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

    const [whisperLanguage, setWhisperLanguage] = useLocalStorage('whisperLanguage', 'ja');
    const [whisperBufferTrimmingSec, setWhisperBufferTrimmingSec] = useLocalStorage('whisperBufferTrimmingSec', '3');
    const [whisperBufferTrimming, setWhisperBufferTrimming] = useLocalStorage('whisperBufferTrimming', 'segment');
    const [whisperDiarization, setWhisperDiarization] = useLocalStorage('whisperDiarization', false);

    const [selectedDeviceId, setSelectedDeviceId] = useLocalStorage<string>('selectedDeviceId', '');

    return {
        enableCorrection, setEnableCorrection,
        selectedEngine, setSelectedEngine,
        ollamaUrl, setOllamaUrl,
        model, setModel,
        correctionTemplate, setCorrectionTemplate,
        minutesTemplate, setMinutesTemplate,
        whisperLanguage, setWhisperLanguage,
        whisperBufferTrimmingSec, setWhisperBufferTrimmingSec,
        whisperBufferTrimming, setWhisperBufferTrimming,
        whisperDiarization, setWhisperDiarization,
        selectedDeviceId, setSelectedDeviceId
    };
}
