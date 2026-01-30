import { decodeToPCMMono } from "@/native/audioDecode"; // ajuste path
import * as AudioModule from "expo-audio";
import * as FileSystem from "expo-file-system/legacy";
import { useMemo, useState } from "react";
import { ActivityIndicator, Button, Text, View } from "react-native";
import { useSpeechToText, WHISPER_TINY } from "react-native-executorch";

// const stt = useSpeechToText({
//   model: {
//     isMultilingual: true, // se for whisper multilingual / tiny normal
//     encoderSource: require("../assets/whisper-tiny-pt/encoder.pte"),
//     decoderSource: require("../assets/whisper-tiny-pt/decoder.pte"),
//     tokenizerSource: require("../assets/whisper-tiny-pt/tokenizer.json"),
//   },
// });

function resampleLinear(input: Float32Array, inRate: number, outRate: number) {
  if (inRate === outRate) return input;

  const ratio = outRate / inRate;
  const outLength = Math.max(1, Math.floor(input.length * ratio));
  const output = new Float32Array(outLength);

  for (let i = 0; i < outLength; i++) {
    const x = i / ratio;
    const x0 = Math.floor(x);
    const x1 = Math.min(x0 + 1, input.length - 1);
    const t = x - x0;
    output[i] = input[x0] * (1 - t) + input[x1] * t;
  }
  return output;
}

function int16LeBase64ToFloat32(base64: string) {
  // decode base64 -> bytes
  const bin = globalThis.atob(base64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);

  // bytes -> Int16LE -> Float32
  const i16 = new Int16Array(bytes.buffer);
  const f32 = new Float32Array(i16.length);
  for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768;
  return f32;
}

function toFileUri(pathOrUri: string) {
  // já é URI
  if (pathOrUri.startsWith("file://") || pathOrUri.startsWith("content://")) {
    return pathOrUri;
  }
  // path absoluto do Android
  if (pathOrUri.startsWith("/")) {
    return `file://${pathOrUri}`;
  }
  return pathOrUri;
}

export default function Home() {
  const [isRecording, setIsRecording] = useState(false);
  const [audioUri, setAudioUri] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);

  const whisper = useSpeechToText({ model: WHISPER_TINY });

  // seu setup que funciona
  const recorderOptions = useMemo(
    () => ({
      isMeteringEnabled: true,
      extension: ".m4a",
      sampleRate: 44100,
      numberOfChannels: 1,
      bitRate: 64000,
      android: {
        outputFormat: "mpeg4",
        audioEncoder: "aac",
      },
      ios: {
        outputFormat: AudioModule.IOSOutputFormat.MPEG4AAC,
        audioQuality: AudioModule.AudioQuality.MAX,
        linearPCMBitDepth: 16,
        linearPCMIsBigEndian: false,
        linearPCMIsFloat: false,
      },
      web: { mimeType: "audio/webm", bitsPerSecond: 128000 },
    }),
    [],
  );

  const recorder = AudioModule.useAudioRecorder(recorderOptions as any);

  async function startRecording() {
    setText("");
    setAudioUri(null);

    await recorder.prepareToRecordAsync();
    await recorder.record();
    setIsRecording(true);
  }

  async function stopRecording() {
    try {
      await recorder.stop();
      setAudioUri(recorder.uri ?? null);
    } finally {
      setIsRecording(false);
    }
  }

  async function transcribe() {
    if (!audioUri) return;

    try {
      setLoading(true);
      setText("");

      // 1) decodifica m4a -> pcm mono (nativo Android)
      const decoded = await decodeToPCMMono(audioUri);
      // decoded.pcmPath é caminho absoluto (ex: /data/user/0/.../cache/decoded-xxx.pcm)

      const pcmUri = toFileUri(decoded.pcmPath);

      // 2) ler PCM como base64
      const base64 = await FileSystem.readAsStringAsync(pcmUri, {
        encoding: "base64" as any,
      });

      // 3) base64 (PCM s16le mono) -> Float32
      const waveform = int16LeBase64ToFloat32(base64);

      // 4) resample -> 16k (Whisper)
      const waveform16k = resampleLinear(waveform, decoded.sampleRate, 16000);

      // 5) transcrever
      // const result = await stt.transcribe(waveform16k, { language: "pt" });
      const result = await whisper.transcribe(waveform16k, { language: "pt" });
      setText(result || "(sem texto)");
    } catch (e) {
      console.error(e);
      setText("Erro ao transcrever");
    } finally {
      setLoading(false);
    }
  }

  return (
    <View
      style={{
        flex: 1,
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        gap: 12,
      }}
    >
      <Text style={{ fontSize: 22, fontWeight: "bold" }}>
        Expo Audio + Decoder (PCM) + Whisper
      </Text>

      <Button
        title={isRecording ? "🎙️ Gravando..." : "🎙️ Gravar áudio"}
        onPress={startRecording}
        disabled={isRecording || loading}
      />
      <Button
        title="⏹️ Parar gravação"
        onPress={stopRecording}
        disabled={!isRecording || loading}
      />
      <Button
        title="🧠 Transcrever"
        onPress={transcribe}
        disabled={isRecording || loading || !audioUri}
      />

      {loading && <ActivityIndicator />}

      {!!audioUri && (
        <Text style={{ fontSize: 12, textAlign: "center" }}>
          Arquivo: {audioUri}
        </Text>
      )}

      {!!text && (
        <Text style={{ marginTop: 10, fontSize: 16, textAlign: "center" }}>
          {text}
        </Text>
      )}
    </View>
  );
}
