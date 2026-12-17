package expo.modules.storyencoder

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.EGLSurface
import android.opengl.GLES20
import android.opengl.GLUtils
import android.os.Bundle
import android.view.Surface
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer

/**
 * Encodes an ordered list of images into an H.264 MP4 "short".
 *
 * options: {
 *   frames: [{ uri: String, frames: Int }],  // frames = output frames this image is held
 *   width: Int, height: Int,                 // even, <= device
 *   fps: Int,                                // output video fps
 *   fit: "contain" | "cover" | "fill",
 *   outPath: String                          // absolute .mp4 path (app-internal)
 * }
 */
class StoryEncoderModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("StoryEncoder")
    Events("onEncodeProgress", "onTranscodeProgress")

    AsyncFunction("encodeStoryAsync") { options: Map<String, Any>, promise: Promise ->
      try {
        val path = encode(options)
        promise.resolve(path)
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_ENCODE_FAILED", e))
      }
    }

    // 1.4.2: general transcode (decode -> GL adjustment -> H.264, audio copy
    // remux, trim). options: { srcPath, outPath, key, startMs, endMs,
    // brightness, contrast, saturation, warmth, rotation, flipH, flipV }
    AsyncFunction("transcodeVideoAsync") { options: Map<String, Any>, promise: Promise ->
      try {
        val key = options["key"] as? String ?: "transcode"
        val transcoder = VideoTranscoder { progress ->
          val ev = Bundle().apply {
            putString("key", key)
            putDouble("progress", progress)
          }
          sendEvent("onTranscodeProgress", ev)
        }
        promise.resolve(transcoder.transcode(options))
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_TRANSCODE_FAILED", e))
      }
    }
  }

  private data class FrameSpec(val uri: String, val frames: Int)

  private fun encode(options: Map<String, Any>): String {
    val rawFrames = options["frames"] as? List<*> ?: throw CodedException("ERR_BAD_ARGS", IllegalArgumentException("frames missing"))
    val frames = rawFrames.mapNotNull { entry ->
      val m = entry as? Map<*, *> ?: return@mapNotNull null
      val uri = m["uri"] as? String ?: return@mapNotNull null
      val n = ((m["frames"] as? Number)?.toInt() ?: 1).coerceIn(1, 240)
      FrameSpec(uri, n)
    }
    if (frames.isEmpty()) throw CodedException("ERR_BAD_ARGS", IllegalArgumentException("no frames"))

    val width = ((options["width"] as? Number)?.toInt() ?: 1080).coerceAtMost(1920).divEven()
    val height = ((options["height"] as? Number)?.toInt() ?: 1920).coerceAtMost(1920).divEven()
    val fps = ((options["fps"] as? Number)?.toInt() ?: 30).coerceIn(1, 120)
    val fit = options["fit"] as? String ?: "cover"
    val outPath = options["outPath"] as? String
        ?: throw CodedException("ERR_BAD_ARGS", IllegalArgumentException("outPath missing"))
    val key = options["key"] as? String ?: "story"

    val outFile = File(outPath)
    outFile.parentFile?.mkdirs()
    if (outFile.exists()) outFile.delete()

    val totalFrames = frames.sumOf { it.frames }
    var doneFrames = 0

    val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
      setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      setInteger(MediaFormat.KEY_BIT_RATE, 14_000_000)
      setInteger(MediaFormat.KEY_FRAME_RATE, fps)
      setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
    }

    android.util.Log.d("StoryEncoder", "encode start: ${width}x${height} @$fps fps, ${frames.size} images, fit=$fit")
    val encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    val muxer = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    var egl: EncoderEgl? = null
    try {
      encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      android.util.Log.d("StoryEncoder", "encoder configured")
      val inputSurface = encoder.createInputSurface()
      encoder.start()
      egl = EncoderEgl(inputSurface, width, height)
      android.util.Log.d("StoryEncoder", "egl ready")
      val program = GlProgram()
      val texture = GlTexture()

      val info = MediaCodec.BufferInfo()
      val state = MuxState()
      var frameIdx = 0L

      for (spec in frames) {
        val bmp = decodeScaled(spec.uri, width, height)
        if (bmp == null) {
          doneFrames += spec.frames
          continue
        }
        val verts = quadVertices(fit, bmp.width.toFloat() / bmp.height.toFloat(), width.toFloat() / height.toFloat())
        val uv = uvForFit(fit, bmp.width.toFloat() / bmp.height.toFloat(), width.toFloat() / height.toFloat())
        repeat(spec.frames) {
          egl.checkCurrent()
          GLES20.glClearColor(0f, 0f, 0f, 1f)
          GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
          GLES20.glViewport(0, 0, width, height)
          GlTexture.bind(texture)
          GLUtils.texImage2D(GLES20.GL_TEXTURE_2D, 0, bmp, 0)
          program.draw(verts, uv)
          egl.setPresentationTimeNs(frameIdx * 1_000_000_000L / fps)
          egl.swap()
          drain(encoder, muxer, info, state, false)
          frameIdx++
          doneFrames++
          if (doneFrames % 12 == 0 || doneFrames == totalFrames) {
            val ev = Bundle().apply {
              putString("key", key)
              putDouble("progress", doneFrames.toDouble() / totalFrames.toDouble())
            }
            sendEvent("onEncodeProgress", ev)
          }
        }
        bmp.recycle()
      }

      // flush: signal EOS on the input surface, then drain until EOS propagates
      egl.checkCurrent()
      encoder.signalEndOfInputStream()
      var safety = 0
      while (!state.eosReached && safety < 10_000) {
        drain(encoder, muxer, info, state, true)
        safety++
      }

      if (state.muxerStarted) muxer.stop()
      muxer.release()
      egl.release()
      encoder.stop()
      encoder.release()
      if (!state.muxerStarted) {
        throw CodedException("ERR_ENCODE_FAILED", IllegalStateException("no video track produced"))
      }
      android.util.Log.d("StoryEncoder", "encode complete: $frameIdx frames -> ${outFile.absolutePath}")
      return outFile.absolutePath
    } catch (e: Throwable) {
      android.util.Log.e("StoryEncoder", "encode failed", e)
      try { muxer.release() } catch (_: Throwable) {}
      try { egl?.release() } catch (_: Throwable) {}
      try { encoder.stop() } catch (_: Throwable) {}
      try { encoder.release() } catch (_: Throwable) {}
      outFile.delete()
      throw CodedException(
        "ERR_ENCODE_FAILED",
        RuntimeException(e.message ?: "encoding failed at unknown step", e)
      )
    }
  }

  private class MuxState {
    var trackIndex = -1
    var muxerStarted = false
    var eosReached = false
    var ptsUs = 0L
  }

  private fun drain(encoder: MediaCodec, muxer: MediaMuxer, info: MediaCodec.BufferInfo, state: MuxState, blocking: Boolean) {
    while (true) {
      val outIndex = encoder.dequeueOutputBuffer(info, if (blocking) 10_000L else 0L)
      when {
        outIndex == MediaCodec.INFO_TRY_AGAIN_LATER -> {
          if (!blocking) return
          // keep waiting for EOS when blocking
        }
        outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
          state.trackIndex = muxer.addTrack(encoder.outputFormat)
          muxer.start()
          state.muxerStarted = true
          android.util.Log.d("StoryEncoder", "muxer started, track $state.trackIndex")
        }
        outIndex >= 0 -> {
          val buffer = encoder.getOutputBuffer(outIndex)
          if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
            info.size = 0
          }
          if (buffer != null && info.size > 0 && state.muxerStarted) {
            buffer.position(info.offset)
            buffer.limit(info.offset + info.size)
            muxer.writeSampleData(state.trackIndex, buffer, info)
          }
          encoder.releaseOutputBuffer(outIndex, false)
          if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
            state.eosReached = true
            return
          }
        }
      }
      if (!blocking) return
    }
  }

  private fun decodeScaled(uri: String, targetW: Int, targetH: Int): Bitmap? {
    return try {
      val path = if (uri.startsWith("file://")) uri.removePrefix("file://") else uri
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeFile(path, bounds)
      if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
      var sample = 1
      while (bounds.outWidth / (sample * 2) >= targetW && bounds.outHeight / (sample * 2) >= targetH) sample *= 2
      val opts = BitmapFactory.Options().apply { inSampleSize = sample }
      val raw = BitmapFactory.decodeFile(path, opts) ?: return null
      if (raw.width <= targetW && raw.height <= targetH) return raw
      val scale = minOf(targetW.toFloat() / raw.width, targetH.toFloat() / raw.height)
      val w = (raw.width * scale).toInt().coerceAtLeast(1)
      val h = (raw.height * scale).toInt().coerceAtLeast(1)
      val scaled = Bitmap.createScaledBitmap(raw, w, h, true)
      if (scaled != raw) raw.recycle()
      scaled
    } catch (_: Throwable) {
      null
    }
  }

  private fun Int.divEven(): Int = if (this % 2 == 0) this else this - 1

  /** quad vertices for fit mode (NDC, triangle strip) */
  private fun quadVertices(fit: String, imgAR: Float, canvasAR: Float): FloatBuffer {
    var x0 = -1f; var x1 = 1f; var y0 = -1f; var y1 = 1f
    if (fit == "contain") {
      if (imgAR > canvasAR) {
        val half = canvasAR / imgAR
        y0 = -half; y1 = half
      } else {
        val half = imgAR / canvasAR
        x0 = -half; x1 = half
      }
    }
    val buf = ByteBuffer.allocateDirect(16 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
    buf.put(floatArrayOf(x0, y0, x1, y0, x0, y1, x1, y1))
    buf.flip() // limit = 8 floats written
    return buf
  }

  /** UV crop for cover mode (else full UV) */
  private fun uvForFit(fit: String, imgAR: Float, canvasAR: Float): FloatBuffer {
    var u0 = 0f; var u1 = 1f; var v0 = 0f; var v1 = 1f
    if (fit == "cover") {
      if (imgAR > canvasAR) {
        val keep = canvasAR / imgAR
        u0 = (1 - keep) / 2f; u1 = (1 + keep) / 2f
      } else {
        val keep = imgAR / canvasAR
        v0 = (1 - keep) / 2f; v1 = (1 + keep) / 2f
      }
    }
    // v0 = top of image in texture space (GLUtils uploads top row first)
    val buf = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
    buf.put(floatArrayOf(u0, v1, u1, v1, u0, v0, u1, v0))
    buf.flip()
    return buf
  }
}

/** Minimal EGL pbuffer-free window surface bound to the encoder input surface. */
private class EncoderEgl(surface: Surface, width: Int, height: Int) {
  private val display: EGLDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
  private val context: EGLContext
  private val eglSurface: EGLSurface
  private val config: EGLConfig

  init {
    val version = IntArray(2)
    check(EGL14.eglInitialize(display, version, 0, version, 1)) { "eglInitialize failed" }
    val attribs = intArrayOf(
      EGL14.EGL_RED_SIZE, 8,
      EGL14.EGL_GREEN_SIZE, 8,
      EGL14.EGL_BLUE_SIZE, 8,
      EGL14.EGL_ALPHA_SIZE, 8,
      EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT,
      EGL_RECORDABLE_ANDROID, 1,
      EGL14.EGL_NONE
    )
    val configs = arrayOfNulls<EGLConfig>(1)
    val num = IntArray(1)
    check(EGL14.eglChooseConfig(display, attribs, 0, configs, 0, 1, num, 0) && num[0] > 0) { "no EGL config" }
    config = configs[0]!!
    val ctxAttribs = intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE)
    context = EGL14.eglCreateContext(display, config, EGL14.EGL_NO_CONTEXT, ctxAttribs, 0)
    check(context != EGL14.EGL_NO_CONTEXT) { "eglCreateContext failed" }
    // window surface takes its size from the Surface — EGL_NONE only
    val surfAttribs = intArrayOf(EGL14.EGL_NONE)
    eglSurface = EGL14.eglCreateWindowSurface(display, config, surface, surfAttribs, 0)
    check(eglSurface != EGL14.EGL_NO_SURFACE) { "eglCreateWindowSurface failed" }
    check(EGL14.eglMakeCurrent(display, eglSurface, eglSurface, context)) { "eglMakeCurrent failed" }
  }

  fun checkCurrent() {
    EGL14.eglMakeCurrent(display, eglSurface, eglSurface, context)
  }

  fun setPresentationTimeNs(ns: Long) {
    EGLExt.eglPresentationTimeANDROID(display, eglSurface, ns)
  }

  fun swap(): Boolean = EGL14.eglSwapBuffers(display, eglSurface)

  fun release() {
    // NOTE: never eglTerminate the default display — the rest of the app's
    // rendering shares it (see grafika EglCore.release).
    EGL14.eglMakeCurrent(
      display,
      EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT
    )
    EGL14.eglDestroySurface(display, eglSurface)
    EGL14.eglDestroyContext(display, context)
  }

  companion object {
    private const val EGL_RECORDABLE_ANDROID = 0x3142
  }
}

/** Thin GL program: textured quad. */
private class GlProgram {
  private val program: Int
  private val posLoc: Int
  private val uvLoc: Int
  private val posBuf: FloatBuffer = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
  private val uvBuf: FloatBuffer = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()

  init {
    val vs = """
      attribute vec2 aPos;
      attribute vec2 aUV;
      varying vec2 vUV;
      void main() {
        gl_Position = vec4(aPos, 0.0, 1.0);
        vUV = aUV;
      }
    """.trimIndent()
    val fs = """
      precision mediump float;
      varying vec2 vUV;
      uniform sampler2D uTex;
      void main() {
        gl_FragColor = texture2D(uTex, vUV);
      }
    """.trimIndent()

    val vShader = compile(GLES20.GL_VERTEX_SHADER, vs)
    val fShader = compile(GLES20.GL_FRAGMENT_SHADER, fs)
    program = GLES20.glCreateProgram()
    GLES20.glAttachShader(program, vShader)
    GLES20.glAttachShader(program, fShader)
    GLES20.glLinkProgram(program)
    posLoc = GLES20.glGetAttribLocation(program, "aPos")
    uvLoc = GLES20.glGetAttribLocation(program, "aUV")
  }

  private fun compile(type: Int, src: String): Int {
    val shader = GLES20.glCreateShader(type)
    GLES20.glShaderSource(shader, src)
    GLES20.glCompileShader(shader)
    val status = IntArray(1)
    GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, status, 0)
    check(status[0] == GLES20.GL_TRUE) { "shader compile failed: " + GLES20.glGetShaderInfoLog(shader) }
    return shader
  }

  fun draw(verts: FloatBuffer, uv: FloatBuffer) {
    GLES20.glUseProgram(program)
    posBuf.clear(); posBuf.put(verts); posBuf.position(0)
    uvBuf.clear(); uvBuf.put(uv); uvBuf.position(0)
    GLES20.glEnableVertexAttribArray(posLoc)
    GLES20.glVertexAttribPointer(posLoc, 2, GLES20.GL_FLOAT, false, 0, posBuf)
    GLES20.glEnableVertexAttribArray(uvLoc)
    GLES20.glVertexAttribPointer(uvLoc, 2, GLES20.GL_FLOAT, false, 0, uvBuf)
    GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    GLES20.glDisableVertexAttribArray(posLoc)
    GLES20.glDisableVertexAttribArray(uvLoc)
  }
}

/**
 * 1.4.2 general video transcode: MediaExtractor/MediaCodec decode into an
 * OES SurfaceTexture, the adjustment shader (same math as the playback
 * module) draws into the H.264 encoder surface, then a remux pass copies
 * a compatible AAC audio track across with trim offsets applied.
 * Output is capped at a 3840 (4K UHD) long edge — the device decodes
 * 4K/8K, but the 765G hardware encoder is not configured above 4K;
 * 8K sources downscale to 4K. Originals are never touched.
 */
private class VideoTranscoder(private val onProgress: (Double) -> Unit) {

  private class TranscodeMuxState {
    var trackIndex = -1
    var muxerStarted = false
    var eosReached = false
  }

  fun transcode(options: Map<String, Any>): String {
    val srcPath = (options["srcPath"] as? String)?.removePrefix("file://")
      ?: throw CodedException("ERR_BAD_ARGS", IllegalArgumentException("srcPath missing"))
    val outPath = options["outPath"] as? String
      ?: throw CodedException("ERR_BAD_ARGS", IllegalArgumentException("outPath missing"))
    val startMs = ((options["startMs"] as? Number)?.toLong() ?: 0L).coerceAtLeast(0L)
    val endMsRaw = (options["endMs"] as? Number)?.toLong() ?: Long.MAX_VALUE
    val brightness = ((options["brightness"] as? Number)?.toFloat() ?: 0f)
    val contrast = ((options["contrast"] as? Number)?.toFloat() ?: 1f)
    val saturation = ((options["saturation"] as? Number)?.toFloat() ?: 1f)
    val warmth = ((options["warmth"] as? Number)?.toFloat() ?: 0f)
    val rotation = (options["rotation"] as? Number)?.toInt() ?: 0
    val flipH = options["flipH"] as? Boolean ?: false
    val flipV = options["flipV"] as? Boolean ?: false

    val outFile = File(outPath)
    outFile.parentFile?.mkdirs()
    val tmpFile = File(outFile.absolutePath + ".video.tmp.mp4")
    if (tmpFile.exists()) tmpFile.delete()
    if (outFile.exists()) outFile.delete()

    val ext = android.media.MediaExtractor()
    ext.setDataSource(srcPath)
    var videoTrack = -1
    var audioTrack = -1
    var srcFormat: MediaFormat? = null
    var audioFormat: MediaFormat? = null
    for (i in 0 until ext.trackCount) {
      val f = ext.getTrackFormat(i)
      val mime = f.getString(MediaFormat.KEY_MIME) ?: continue
      if (mime.startsWith("video/") && videoTrack < 0) { videoTrack = i; srcFormat = f }
      if (mime.startsWith("audio/") && audioTrack < 0) { audioTrack = i; audioFormat = f }
    }
    val fmt = srcFormat ?: throw CodedException("ERR_TRANSCODE_FAILED", IllegalStateException("no video track"))
    val mime = fmt.getString(MediaFormat.KEY_MIME) ?: throw CodedException("ERR_TRANSCODE_FAILED", IllegalStateException("video mime missing"))
    val srcW = fmt.getInteger(MediaFormat.KEY_WIDTH)
    val srcH = fmt.getInteger(MediaFormat.KEY_HEIGHT)
    val durationUs = if (fmt.containsKey(MediaFormat.KEY_DURATION)) fmt.getLong(MediaFormat.KEY_DURATION) else 0L

    // MediaCodec emits storage-oriented frames; bake the container's display
    // rotation as well as the user's manual rotation into the output pixels.
    val metaRotation = if (fmt.containsKey(MediaFormat.KEY_ROTATION)) fmt.getInteger(MediaFormat.KEY_ROTATION) else 0
    val totalRotation = ((rotation + metaRotation) % 360 + 360) % 360
    val swapped = totalRotation == 90 || totalRotation == 270
    var outW = if (swapped) srcH else srcW
    var outH = if (swapped) srcW else srcH
    val longEdge = maxOf(outW, outH)
    if (longEdge > 3840) {
      val s = 3840f / longEdge
      outW = (outW * s).toInt(); outH = (outH * s).toInt()
    }
    outW = outW.coerceAtLeast(2).let { if (it % 2 == 0) it else it - 1 }
    outH = outH.coerceAtLeast(2).let { if (it % 2 == 0) it else it - 1 }
    val fps = if (fmt.containsKey(MediaFormat.KEY_FRAME_RATE)) fmt.getInteger(MediaFormat.KEY_FRAME_RATE).coerceIn(1, 60) else 30
    val endUs = if (endMsRaw == Long.MAX_VALUE) Long.MAX_VALUE else endMsRaw * 1000L
    val startUs = startMs * 1000L

    // --- decode (into OES texture) -> GL adjustment -> H.264 encode ---
    val texIds = IntArray(1)
    // GL texture must be created with a current context; EncoderEgl does that below,
    // so create the decoder surface first, then the texture in the encode block.
    val encoderFormat = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, outW, outH).apply {
      setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
      setInteger(MediaFormat.KEY_BIT_RATE, transcodeBitrate(outW, outH, fps))
      setInteger(MediaFormat.KEY_FRAME_RATE, fps)
      setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
    }
    val encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
    val muxer = MediaMuxer(tmpFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    var egl: EncoderEgl? = null
    var decoder: MediaCodec? = null
    val latch = FrameLatch()
    try {
      encoder.configure(encoderFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
      val encoderSurface = encoder.createInputSurface()
      encoder.start()
      egl = EncoderEgl(encoderSurface, outW, outH)

      GLES20.glGenTextures(1, texIds, 0)
      val oesTex = texIds[0]
      GLES20.glBindTexture(android.opengl.GLES11Ext.GL_TEXTURE_EXTERNAL_OES, oesTex)
      GLES20.glTexParameteri(android.opengl.GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
      GLES20.glTexParameteri(android.opengl.GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
      GLES20.glTexParameteri(android.opengl.GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
      GLES20.glTexParameteri(android.opengl.GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
      val st = android.graphics.SurfaceTexture(oesTex)
      st.setOnFrameAvailableListener { latch.signal() }
      val decoderSurface = Surface(st)

      decoder = MediaCodec.createDecoderByType(mime)
      decoder.configure(fmt, decoderSurface, null, 0)
      decoder.start()

      val program = AdjustmentGlProgram()
      val info = MediaCodec.BufferInfo()
      val state = TranscodeMuxState()
      ext.selectTrack(videoTrack)
      if (startUs > 0) ext.seekTo(startUs, android.media.MediaExtractor.SEEK_TO_CLOSEST_SYNC)

      val verts = fullQuad()
      val uv = uvForFlip(flipH, flipV)
      var inputDone = false
      var outputDone = false
      var lastProgress = -1.0
      while (!outputDone) {
        if (!inputDone) {
          val inIndex = decoder.dequeueInputBuffer(10_000)
          if (inIndex >= 0) {
            val inBuf = decoder.getInputBuffer(inIndex)
            val size = ext.readSampleData(inBuf!!, 0)
            if (size < 0) {
              decoder.queueInputBuffer(inIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            } else if (ext.sampleTime <= endUs) {
              decoder.queueInputBuffer(inIndex, 0, size, ext.sampleTime, 0)
              ext.advance()
            } else {
              decoder.queueInputBuffer(inIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
              inputDone = true
            }
          }
        }
        val outIndex = decoder.dequeueOutputBuffer(info, 10_000)
        when {
          outIndex == MediaCodec.INFO_TRY_AGAIN_LATER -> drainEncoder(encoder, muxer, info, state, false)
          outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> Unit
          outIndex >= 0 -> {
            val ptsUs = info.presentationTimeUs
            if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
              decoder.releaseOutputBuffer(outIndex, false)
              outputDone = true
            } else {
              latch.reset()
              decoder.releaseOutputBuffer(outIndex, true)
              latch.awaitFrame()
              if (ptsUs >= startUs && ptsUs <= endUs) {
                egl.checkCurrent()
                GLES20.glViewport(0, 0, outW, outH)
                GLES20.glClearColor(0f, 0f, 0f, 1f)
                GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
                val stMatrix = FloatArray(16)
                st.getTransformMatrix(stMatrix)
                val combined = combineRotation(stMatrix, totalRotation)
                GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
                GLES20.glBindTexture(android.opengl.GLES11Ext.GL_TEXTURE_EXTERNAL_OES, oesTex)
                program.draw(verts, uv, combined, brightness, contrast, saturation, warmth)
                egl.setPresentationTimeNs((ptsUs - startUs).coerceAtLeast(0L) * 1000L)
                egl.swap()
                if (durationUs > 0) {
                  val p = ((ptsUs - startUs).toDouble() / ((endUs.coerceAtMost(durationUs) - startUs).coerceAtLeast(1L).toDouble())).coerceIn(0.0, 1.0)
                  if (p - lastProgress > 0.02 || p >= 1.0) { lastProgress = p; onProgress(p * 0.9) }
                }
              }
              drainEncoder(encoder, muxer, info, state, false)
            }
          }
        }
      }
      egl.checkCurrent()
      encoder.signalEndOfInputStream()
      var safety = 0
      while (!state.eosReached && safety < 10_000) {
        drainEncoder(encoder, muxer, info, state, true)
        safety++
      }
      if (state.muxerStarted) muxer.stop()
      muxer.release()
      egl.release(); egl = null
      encoder.stop(); encoder.release()
      decoder.stop(); decoder.release(); decoder = null
      st.release()
      ext.release()
      if (!state.muxerStarted) throw CodedException("ERR_TRANSCODE_FAILED", IllegalStateException("no video track produced"))
    } catch (e: Throwable) {
      try { muxer.release() } catch (_: Throwable) {}
      try { egl?.release() } catch (_: Throwable) {}
      try { encoder.stop() } catch (_: Throwable) {}
      try { encoder.release() } catch (_: Throwable) {}
      try { decoder?.stop() } catch (_: Throwable) {}
      try { decoder?.release() } catch (_: Throwable) {}
      tmpFile.delete()
      if (e is CodedException) throw e
      throw CodedException("ERR_TRANSCODE_FAILED", RuntimeException(e.message ?: "transcode failed", e))
    }

    // --- remux pass: carry a compatible AAC track across (trim-offset applied) ---
    val audioMime = audioFormat?.getString(MediaFormat.KEY_MIME) ?: ""
    val canCopyAudio = audioTrack >= 0 && (audioMime.startsWith("audio/mp4a") || audioMime.startsWith("audio/aac"))
    if (canCopyAudio) {
      try {
        remuxWithAudio(tmpFile, outFile, srcPath, audioTrack, startUs, endUs)
        tmpFile.delete()
      } catch (_: Throwable) {
        // Silent-with-warning fallback: keep the video-only encode.
        if (!tmpFile.renameTo(outFile)) { tmpFile.copyTo(outFile, overwrite = true); tmpFile.delete() }
      }
    } else {
      if (!tmpFile.renameTo(outFile)) { tmpFile.copyTo(outFile, overwrite = true); tmpFile.delete() }
    }
    onProgress(1.0)
    return outFile.absolutePath
  }

  private fun remuxWithAudio(videoTmp: File, outFile: File, srcPath: String, audioTrack: Int, startUs: Long, endUs: Long) {
    val vExt = android.media.MediaExtractor().apply { setDataSource(videoTmp.absolutePath) }
    val aExt = android.media.MediaExtractor().apply { setDataSource(srcPath) }
    val muxer = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    try {
      var vTrack = -1; var aOutTrack = -1
      for (i in 0 until vExt.trackCount) {
        val f = vExt.getTrackFormat(i)
        if ((f.getString(MediaFormat.KEY_MIME) ?: "").startsWith("video/")) { vTrack = muxer.addTrack(f); vExt.selectTrack(i) }
      }
      val aFmt = aExt.getTrackFormat(audioTrack)
      aOutTrack = muxer.addTrack(aFmt)
      aExt.selectTrack(audioTrack)
      if (startUs > 0) aExt.seekTo(startUs, android.media.MediaExtractor.SEEK_TO_CLOSEST_SYNC)
      muxer.start()
      val info = MediaCodec.BufferInfo()
      fun copyTrack(ext: android.media.MediaExtractor, track: Int, rebased: Boolean) {
        val buf = ByteBuffer.allocate(1024 * 1024)
        while (true) {
          val size = ext.readSampleData(buf, 0)
          if (size < 0) break
          val pts = ext.sampleTime
          buf.position(0); buf.limit(size)
          val outInfo = MediaCodec.BufferInfo().apply {
            offset = 0; this.size = size
            presentationTimeUs = if (rebased) (pts - startUs).coerceAtLeast(0L) else pts
            flags = if (ext.sampleFlags and android.media.MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0
          }
          if (!rebased || (pts >= startUs && pts <= endUs)) muxer.writeSampleData(track, buf, outInfo)
          ext.advance()
        }
      }
      copyTrack(vExt, vTrack, false)
      copyTrack(aExt, aOutTrack, true)
      muxer.stop()
    } finally {
      try { muxer.release() } catch (_: Throwable) {}
      try { vExt.release() } catch (_: Throwable) {}
      try { aExt.release() } catch (_: Throwable) {}
    }
  }

  /** ~0.18 bits/pixel/frame (12 Mbps at 1080p30), clamped 8–45 Mbps for 4K. */
  private fun transcodeBitrate(w: Int, h: Int, fps: Int): Int =
    (w.toLong() * h.toLong() * fps * 18 / 100).coerceIn(8_000_000L, 45_000_000L).toInt()

  private fun fullQuad(): FloatBuffer {
    val buf = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
    buf.put(floatArrayOf(-1f, -1f, 1f, -1f, -1f, 1f, 1f, 1f)); buf.flip()
    return buf
  }

  private fun uvForFlip(flipH: Boolean, flipV: Boolean): FloatBuffer {
    val u0 = if (flipH) 1f else 0f; val u1 = if (flipH) 0f else 1f
    val v0 = if (flipV) 1f else 0f; val v1 = if (flipV) 0f else 1f
    val buf = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
    buf.put(floatArrayOf(u0, v0, u1, v0, u0, v1, u1, v1)); buf.flip()
    return buf
  }

  private fun combineRotation(stMatrix: FloatArray, rotationDeg: Int): FloatArray {
    if (rotationDeg == 0) return stMatrix
    val rot = FloatArray(16)
    android.opengl.Matrix.setIdentityM(rot, 0)
    android.opengl.Matrix.rotateM(rot, 0, -rotationDeg.toFloat(), 0f, 0f, 1f)
    val out = FloatArray(16)
    android.opengl.Matrix.multiplyMM(out, 0, rot, 0, stMatrix, 0)
    return out
  }

  private fun drainEncoder(encoder: MediaCodec, muxer: MediaMuxer, info: MediaCodec.BufferInfo, state: TranscodeMuxState, blocking: Boolean) {
    // Local copy of the story encoder's drain (that one is a member of
    // StoryEncoderModule and not reachable from here).
    while (true) {
      val outIndex = encoder.dequeueOutputBuffer(info, if (blocking) 10_000L else 0L)
      when {
        outIndex == MediaCodec.INFO_TRY_AGAIN_LATER -> {
          if (!blocking) return
        }
        outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
          state.trackIndex = muxer.addTrack(encoder.outputFormat)
          muxer.start()
          state.muxerStarted = true
        }
        outIndex >= 0 -> {
          val buffer = encoder.getOutputBuffer(outIndex)
          if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
          if (buffer != null && info.size > 0 && state.muxerStarted) {
            buffer.position(info.offset)
            buffer.limit(info.offset + info.size)
            muxer.writeSampleData(state.trackIndex, buffer, info)
          }
          encoder.releaseOutputBuffer(outIndex, false)
          if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
            state.eosReached = true
            return
          }
        }
      }
      if (!blocking) return
    }
  }
}

private class FrameLatch {
  private var available = false
  fun reset() { synchronized(this) { available = false } }
  fun signal() { synchronized(this) { available = true; (this as java.lang.Object).notifyAll() } }
  fun awaitFrame() {
    synchronized(this) {
      var waited = 0L
      while (!available && waited < 100) {
        try { (this as java.lang.Object).wait(10) } catch (_: InterruptedException) { break }
        waited += 10
      }
    }
  }
}

/** OES adjustment program for the transcode pass (mirrors playback math). */
private class AdjustmentGlProgram {
  private val program: Int
  private val posLoc: Int
  private val uvLoc: Int
  private val texMatLoc: Int
  private val brightLoc: Int
  private val contrastLoc: Int
  private val satLoc: Int
  private val warmLoc: Int
  private val posBuf: FloatBuffer = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
  private val uvBuf: FloatBuffer = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()

  init {
    val vs = """
      attribute vec2 aPos;
      attribute vec2 aUV;
      uniform mat4 uTexMatrix;
      varying vec2 vUV;
      void main() { gl_Position = vec4(aPos, 0.0, 1.0); vUV = (uTexMatrix * vec4(aUV, 0.0, 1.0)).xy; }
    """.trimIndent()
    val fs = """
      #extension GL_OES_EGL_image_external : require
      precision mediump float;
      varying vec2 vUV;
      uniform samplerExternalOES uTex;
      uniform float uBrightness;
      uniform float uContrast;
      uniform float uSaturation;
      uniform float uWarmth;
      void main() {
        vec3 c = texture2D(uTex, vUV).rgb;
        float luma = dot(c, vec3(0.299, 0.587, 0.114));
        c = mix(vec3(luma), c, uSaturation);
        c = (c - 0.5) * uContrast + 0.5 + uBrightness;
        c.r *= 1.0 + uWarmth * 0.25;
        c.b *= 1.0 - uWarmth * 0.25;
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
      }
    """.trimIndent()
    val vShader = compile(GLES20.GL_VERTEX_SHADER, vs)
    val fShader = compile(GLES20.GL_FRAGMENT_SHADER, fs)
    program = GLES20.glCreateProgram()
    GLES20.glAttachShader(program, vShader); GLES20.glAttachShader(program, fShader)
    GLES20.glLinkProgram(program)
    val status = IntArray(1)
    GLES20.glGetProgramiv(program, GLES20.GL_LINK_STATUS, status, 0)
    check(status[0] == GLES20.GL_TRUE) { "link failed: " + GLES20.glGetProgramInfoLog(program) }
    posLoc = GLES20.glGetAttribLocation(program, "aPos")
    uvLoc = GLES20.glGetAttribLocation(program, "aUV")
    texMatLoc = GLES20.glGetUniformLocation(program, "uTexMatrix")
    brightLoc = GLES20.glGetUniformLocation(program, "uBrightness")
    contrastLoc = GLES20.glGetUniformLocation(program, "uContrast")
    satLoc = GLES20.glGetUniformLocation(program, "uSaturation")
    warmLoc = GLES20.glGetUniformLocation(program, "uWarmth")
  }

  private fun compile(type: Int, src: String): Int {
    val shader = GLES20.glCreateShader(type)
    GLES20.glShaderSource(shader, src); GLES20.glCompileShader(shader)
    val status = IntArray(1)
    GLES20.glGetShaderiv(shader, GLES20.GL_COMPILE_STATUS, status, 0)
    check(status[0] == GLES20.GL_TRUE) { "shader failed: " + GLES20.glGetShaderInfoLog(shader) }
    return shader
  }

  fun draw(verts: FloatBuffer, uv: FloatBuffer, texMatrix: FloatArray, brightness: Float, contrast: Float, saturation: Float, warmth: Float) {
    GLES20.glUseProgram(program)
    GLES20.glUniformMatrix4fv(texMatLoc, 1, false, texMatrix, 0)
    GLES20.glUniform1f(brightLoc, brightness)
    GLES20.glUniform1f(contrastLoc, contrast)
    GLES20.glUniform1f(satLoc, saturation)
    GLES20.glUniform1f(warmLoc, warmth)
    GLES20.glUniform1i(GLES20.glGetUniformLocation(program, "uTex"), 0)
    posBuf.clear(); posBuf.put(verts); posBuf.position(0)
    uvBuf.clear(); uvBuf.put(uv); uvBuf.position(0)
    GLES20.glEnableVertexAttribArray(posLoc)
    GLES20.glVertexAttribPointer(posLoc, 2, GLES20.GL_FLOAT, false, 0, posBuf)
    GLES20.glEnableVertexAttribArray(uvLoc)
    GLES20.glVertexAttribPointer(uvLoc, 2, GLES20.GL_FLOAT, false, 0, uvBuf)
    GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4)
    GLES20.glDisableVertexAttribArray(posLoc)
    GLES20.glDisableVertexAttribArray(uvLoc)
  }
}

/** Single reusable 2D texture. */
private class GlTexture {
  private val id: Int

  init {
    val ids = IntArray(1)
    GLES20.glGenTextures(1, ids, 0)
    id = ids[0]
    GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, id)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
    GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
  }

  companion object {
    fun bind(t: GlTexture) {
      GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, t.id)
    }
  }
}
