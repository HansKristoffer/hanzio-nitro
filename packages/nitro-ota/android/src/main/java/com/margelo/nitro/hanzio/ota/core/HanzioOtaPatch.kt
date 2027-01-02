package com.margelo.nitro.hanzio.ota.core

import java.io.ByteArrayOutputStream
import java.util.zip.Inflater

/**
 * Applies the binary patches that `publish` makes with NitroUI's `createBsdiffPatch`: a 32 byte
 * header ("NOTAPAT1", sizes, flags) and then the control, diff and extra streams, each with zlib.
 */
object HanzioOtaPatch {
  private const val HEADER_SIZE = 32
  private const val FLAG_ZLIB = 1L
  private val MAGIC = "NOTAPAT1".toByteArray(Charsets.US_ASCII)

  /** Throws when the patch is damaged or doesn't make exactly `expectedSize` bytes. */
  fun apply(old: ByteArray, patch: ByteArray, expectedSize: Int): ByteArray {
    require(patch.size >= HEADER_SIZE && MAGIC.indices.all { patch[it] == MAGIC[it] }) { "Not an OTA patch" }
    require(uint32(patch, 8) == expectedSize.toLong() && uint32(patch, 12) == 0L) { "OTA patch makes another size" }
    val controlSize = uint32(patch, 16)
    val diffSize = uint32(patch, 20)
    val extraSize = uint32(patch, 24)
    require(uint32(patch, 28) == FLAG_ZLIB) { "Unsupported OTA patch compression" }
    require(HEADER_SIZE + controlSize + diffSize + extraSize == patch.size.toLong()) { "OTA patch is cut off" }

    val diffStart = HEADER_SIZE + controlSize.toInt()
    val extraStart = diffStart + diffSize.toInt()
    // Every 12 byte control record makes output, apart from one in a row that only moves.
    val control = inflate(patch, HEADER_SIZE, controlSize.toInt(), 24L * (expectedSize + 1L))
    val diff = inflate(patch, diffStart, diffSize.toInt(), expectedSize.toLong())
    val extra = inflate(patch, extraStart, extraSize.toInt(), expectedSize.toLong())
    require(control.size % 12 == 0) { "OTA patch control stream is damaged" }

    val out = ByteArray(expectedSize)
    var oldPos = 0L
    var newPos = 0
    var diffPos = 0
    var extraPos = 0
    for (record in control.indices step 12) {
      val add = uint32(control, record)
      val copy = uint32(control, record + 4)
      val seek = uint32(control, record + 8).toInt()
      require(add <= diff.size - diffPos && copy <= extra.size - extraPos && add + copy <= expectedSize - newPos) {
        "OTA patch writes too much"
      }
      for (i in 0 until add.toInt()) {
        val from = oldPos + i
        val base = if (from >= 0 && from < old.size) old[from.toInt()].toInt() else 0
        out[newPos + i] = (base + diff[diffPos + i]).toByte()
      }
      newPos += add.toInt()
      diffPos += add.toInt()
      extra.copyInto(out, newPos, extraPos, extraPos + copy.toInt())
      newPos += copy.toInt()
      extraPos += copy.toInt()
      oldPos += add + seek
    }
    require(newPos == expectedSize) { "OTA patch writes too little" }
    return out
  }

  private fun uint32(data: ByteArray, at: Int): Long =
    (0..3).fold(0L) { value, i -> value or ((data[at + i].toLong() and 0xff) shl (8 * i)) }

  private fun inflate(data: ByteArray, offset: Int, length: Int, limit: Long): ByteArray {
    val inflater = Inflater()
    try {
      inflater.setInput(data, offset, length)
      val out = ByteArrayOutputStream()
      val buffer = ByteArray(32 * 1024)
      while (!inflater.finished()) {
        val count = inflater.inflate(buffer)
        require(count > 0 || inflater.finished()) { "OTA patch stream is cut off" }
        out.write(buffer, 0, count)
        require(out.size() <= limit) { "OTA patch stream is too long" }
      }
      return out.toByteArray()
    } finally {
      inflater.end()
    }
  }
}
