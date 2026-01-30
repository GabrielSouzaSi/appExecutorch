package com.anonymous.appExecutorch.audiodecode

import android.media.*
import android.net.Uri
import com.facebook.react.bridge.*
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import kotlin.math.roundToInt

class AudioDecodeModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "AudioDecode"

  /**
   * Decodifica um arquivo de áudio (ex: m4a/aac) para PCM 16-bit little-endian MONO.
   * - Saída: arquivo .pcm (raw s16le mono) dentro do cache do app
   * - Retorna: { pcmPath, sampleRate, channelsIn, channelsOut }
   *
   * Observação: não reamostra. Mantém sampleRate original do arquivo.
   */
  @ReactMethod
  fun decodeToPCMMono(inputUri: String, promise: Promise) {
    try {
      val ctx = reactContext.applicationContext
      val uri = Uri.parse(inputUri)

      val extractor = MediaExtractor()
      extractor.setDataSource(ctx, uri, null)

      var trackIndex = -1
      var format: MediaFormat? = null

      for (i in 0 until extractor.trackCount) {
        val f = extractor.getTrackFormat(i)
        val mime = f.getString(MediaFormat.KEY_MIME) ?: ""
        if (mime.startsWith("audio/")) {
          trackIndex = i
          format = f
          break
        }
      }

      if (trackIndex < 0 || format == null) {
        extractor.release()
        promise.reject("NO_AUDIO_TRACK", "Nenhuma trilha de áudio encontrada")
        return
      }

      extractor.selectTrack(trackIndex)

      val mime = format.getString(MediaFormat.KEY_MIME) ?: "audio/mp4a-latm"
      val decoder = MediaCodec.createDecoderByType(mime)
      decoder.configure(format, null, null, 0)
      decoder.start()

      val sampleRate = if (format.containsKey(MediaFormat.KEY_SAMPLE_RATE))
        format.getInteger(MediaFormat.KEY_SAMPLE_RATE) else 44100

      val channelsIn = if (format.containsKey(MediaFormat.KEY_CHANNEL_COUNT))
        format.getInteger(MediaFormat.KEY_CHANNEL_COUNT) else 1

      val channelsOut = 1 // vamos downmix para mono

      // arquivo de saída PCM (raw s16le)
      val outFile = File(ctx.cacheDir, "decoded-${System.currentTimeMillis()}.pcm")
      val fos = FileOutputStream(outFile)

      val bufferInfo = MediaCodec.BufferInfo()
      var sawInputEOS = false
      var sawOutputEOS = false

      while (!sawOutputEOS) {
        // Feed input
        if (!sawInputEOS) {
          val inIndex = decoder.dequeueInputBuffer(10_000)
          if (inIndex >= 0) {
            val inputBuffer: ByteBuffer? = decoder.getInputBuffer(inIndex)
            if (inputBuffer != null) {
              val sampleSize = extractor.readSampleData(inputBuffer, 0)
              if (sampleSize < 0) {
                decoder.queueInputBuffer(
                  inIndex, 0, 0, 0L,
                  MediaCodec.BUFFER_FLAG_END_OF_STREAM
                )
                sawInputEOS = true
              } else {
                val presentationTimeUs = extractor.sampleTime
                decoder.queueInputBuffer(inIndex, 0, sampleSize, presentationTimeUs, 0)
                extractor.advance()
              }
            }
          }
        }

        // Drain output
        val outIndex = decoder.dequeueOutputBuffer(bufferInfo, 10_000)
        when {
          outIndex >= 0 -> {
            val outputBuffer = decoder.getOutputBuffer(outIndex)
            if (outputBuffer != null && bufferInfo.size > 0) {
              val chunk = ByteArray(bufferInfo.size)
              outputBuffer.get(chunk)
              outputBuffer.clear()

              // chunk é PCM 16-bit interleaved (geralmente)
              // Downmix para mono se channelsIn > 1
              val monoBytes = if (channelsIn > 1) {
                downmixS16LEToMono(chunk, channelsIn)
              } else {
                chunk
              }

              fos.write(monoBytes)
            }

            decoder.releaseOutputBuffer(outIndex, false)

            if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
              sawOutputEOS = true
            }
          }

          outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
            // pode ignorar; alguns codecs mudam formato
          }

          outIndex == MediaCodec.INFO_TRY_AGAIN_LATER -> {
            // nada agora
          }
        }
      }

      fos.flush()
      fos.close()
      extractor.release()
      decoder.stop()
      decoder.release()

      val map = Arguments.createMap().apply {
        putString("pcmPath", outFile.absolutePath)
        putInt("sampleRate", sampleRate)
        putInt("channelsIn", channelsIn)
        putInt("channelsOut", channelsOut)
        putString("encoding", "s16le")
      }

      promise.resolve(map)
    } catch (e: Exception) {
      promise.reject("DECODE_ERROR", e.message, e)
    }
  }

  /**
   * Recebe PCM s16le interleaved (N canais) e retorna PCM s16le MONO.
   * Para cada frame: média simples dos canais.
   */
  private fun downmixS16LEToMono(input: ByteArray, channels: Int): ByteArray {
    // cada sample = 2 bytes (Int16)
    val totalSamples = input.size / 2
    val frames = totalSamples / channels
    val out = ByteArray(frames * 2)

    var inSampleIndex = 0
    var outByteIndex = 0

    for (f in 0 until frames) {
      var sum = 0
      for (c in 0 until channels) {
        val lo = input[inSampleIndex * 2].toInt() and 0xFF
        val hi = input[inSampleIndex * 2 + 1].toInt()
        val s = (hi shl 8) or lo
        // converter pra signed 16
        val sample = if (s and 0x8000 != 0) s - 0x10000 else s
        sum += sample
        inSampleIndex++
      }
      val avg = (sum / channels).coerceIn(-32768, 32767)

      // escreve little-endian
      out[outByteIndex] = (avg and 0xFF).toByte()
      out[outByteIndex + 1] = ((avg shr 8) and 0xFF).toByte()
      outByteIndex += 2
    }

    return out
  }
}
