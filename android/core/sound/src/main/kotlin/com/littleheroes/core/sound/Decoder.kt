package com.littleheroes.core.sound

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaDataSource
import android.media.MediaExtractor
import android.media.MediaFormat
import java.io.IOException
import java.nio.ByteOrder

/** Turns a file such as Opus in WebM into samples. Takes a moment, so never call it on the main thread. */
internal fun decode(file: ByteArray): Recording {
    val extractor = MediaExtractor()
    var codec: MediaCodec? = null
    try {
        extractor.setDataSource(InMemory(file))
        val track = (0 until extractor.trackCount).firstOrNull { extractor.getTrackFormat(it).kind?.startsWith("audio/") == true }
            ?: throw IOException("No sound in this file")
        val format = extractor.getTrackFormat(track)
        extractor.selectTrack(track)
        val decoder = MediaCodec.createDecoderByType(format.kind!!)
        codec = decoder
        decoder.configure(format, null, null, 0)
        decoder.start()
        return Recording(samplesOf(extractor, decoder))
    } catch (e: IllegalStateException) { // CodecException is one of these.
        throw IOException("This sound can't be played here", e)
    } catch (e: IllegalArgumentException) {
        throw IOException("This sound can't be played here", e)
    } finally {
        codec?.release()
        extractor.release()
    }
}

private val MediaFormat.kind get() = getString(MediaFormat.KEY_MIME)

private fun samplesOf(extractor: MediaExtractor, codec: MediaCodec): ShortArray {
    val out = Samples()
    val info = MediaCodec.BufferInfo()
    var isAllIn = false
    while (true) {
        if (!isAllIn) {
            val slot = codec.dequeueInputBuffer(WAIT_US)
            if (slot >= 0) {
                val size = extractor.readSampleData(codec.getInputBuffer(slot)!!, 0)
                isAllIn = size < 0
                if (isAllIn) {
                    codec.queueInputBuffer(slot, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                } else {
                    codec.queueInputBuffer(slot, 0, size, extractor.sampleTime, 0)
                    extractor.advance()
                }
            }
        }
        val slot = codec.dequeueOutputBuffer(info, WAIT_US)
        if (slot < 0) continue
        val format = codec.getOutputFormat(slot)
        val encoding = format.getInteger(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
        if (encoding != AudioFormat.ENCODING_PCM_16BIT || format.getInteger(MediaFormat.KEY_SAMPLE_RATE) != RATE) {
            throw IOException("Sounds have to be 16 bit at $RATE Hz")
        }
        val sound = codec.getOutputBuffer(slot)!!.order(ByteOrder.nativeOrder())
        sound.position(info.offset).limit(info.offset + info.size)
        val samples = ShortArray(info.size / Short.SIZE_BYTES).also { sound.asShortBuffer().get(it) }
        out.add(samples, format.getInteger(MediaFormat.KEY_CHANNEL_COUNT))
        codec.releaseOutputBuffer(slot, false)
        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return out.all()
    }
}

/** Collects samples and mixes channels down to one. */
internal class Samples {
    private var kept = ShortArray(RATE * 8)
    private var count = 0

    fun add(samples: ShortArray, channels: Int) {
        val added = samples.size / channels
        if (count + added > kept.size) kept = kept.copyOf(maxOf(kept.size * 2, count + added))
        for (i in 0 until added) {
            var sum = 0
            for (channel in 0 until channels) sum += samples[i * channels + channel]
            kept[count + i] = (sum / channels).toShort()
        }
        count += added
    }

    fun all(): ShortArray = kept.copyOf(count)
}

private const val WAIT_US = 10_000L

private class InMemory(private val file: ByteArray) : MediaDataSource() {
    override fun getSize() = file.size.toLong()
    override fun close() = Unit

    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        if (position >= file.size) return -1
        val count = minOf(size, file.size - position.toInt())
        file.copyInto(buffer, offset, position.toInt(), position.toInt() + count)
        return count
    }
}
