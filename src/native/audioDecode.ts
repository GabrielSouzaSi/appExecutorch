import { NativeModules } from "react-native";

type DecodeResult = {
  pcmPath: string; // caminho absoluto no Android
  sampleRate: number; // ex: 44100
  channelsIn: number; // ex: 2
  channelsOut: number; // 1 (mono)
  encoding: "s16le";
};

const { AudioDecode } = NativeModules;

export async function decodeToPCMMono(inputUri: string): Promise<DecodeResult> {
  if (!AudioDecode?.decodeToPCMMono) {
    throw new Error(
      "AudioDecode native module não encontrado. Rebuild o Dev Client.",
    );
  }
  return AudioDecode.decodeToPCMMono(inputUri);
}
