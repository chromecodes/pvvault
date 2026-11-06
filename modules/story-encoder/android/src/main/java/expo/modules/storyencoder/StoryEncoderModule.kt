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
    Events("onEncodeProgress")

    AsyncFunction("encodeStoryAsync") { options: Map<String, Any>, promise: Promise ->
      try {
        val path = encode(options)
        promise.resolve(path)
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_ENCODE_FAILED", e))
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
