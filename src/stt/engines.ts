export type STTEngine = "A_MULTILINGUAL" | "B_LOCAL_PTE";

export type TranscribeResult = {
  text: string;
  engine: STTEngine;
};
