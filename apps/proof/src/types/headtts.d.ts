// HeadTTS ships plain ESM with no type declarations. These are the members the
// device proof actually uses, transcribed from modules/headtts.mjs (v2.0.0).
declare module '@met4citizen/headtts' {
  export interface HeadTTSAudioMessage {
    type?: string;
    id?: number;
    audio?: AudioBuffer;
    visemes?: string[];
    vtimes?: number[];
    vdurations?: number[];
    phonemes?: string[];
    words?: string[];
    wtimes?: number[];
    wdurations?: number[];
    metaData?: Record<string, unknown>;
    userData?: Record<string, unknown>;
  }

  export interface HeadTTSSettings {
    endpoints?: string[];
    audioCtx?: AudioContext | null;
    workerModule?: string | null;
    transformersModule?: string;
    model?: string;
    dtypeWebgpu?: string;
    dtypeWasm?: string;
    languages?: string[];
    dictionaryURL?: string;
    voiceURL?: string;
    voices?: string[];
    defaultVoice?: string;
    defaultLanguage?: string;
    defaultSpeed?: number;
    defaultAudioEncoding?: string;
    deltaStart?: number;
    deltaEnd?: number;
    splitSentences?: boolean;
    splitLength?: number;
    trace?: number;
  }

  export class HeadTTS {
    constructor(settings?: HeadTTSSettings | null, onerror?: ((error: unknown) => void) | null);
    connect(
      settings?: HeadTTSSettings | null,
      onprogress?: ((event: ProgressEvent) => void) | null,
      onerror?: ((error: unknown) => void) | null,
    ): Promise<void>;
    setup(data?: Record<string, unknown>, onerror?: ((error: unknown) => void) | null): Promise<unknown>;
    synthesize(
      data: { input: string | Array<string | Record<string, unknown>>; voice?: string; language?: string; speed?: number },
      onmessage?: ((message: HeadTTSAudioMessage) => void) | null,
      onerror?: ((error: unknown) => void) | null,
    ): Promise<HeadTTSAudioMessage | HeadTTSAudioMessage[]>;
    clear(): void;
  }
}
