package expo.modules.adjustedvideo

import android.content.Context
import android.graphics.SurfaceTexture
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.net.Uri
import android.opengl.EGL14
import android.opengl.EGLConfig
import android.opengl.EGLContext
import android.opengl.EGLDisplay
import android.opengl.EGLExt
import android.opengl.GLES11Ext
import android.opengl.GLES20
import android.os.Handler
import android.os.HandlerThread
import android.view.Surface
import android.view.TextureView
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer

/**
 * 1.4 Path A render path: Media3/ExoPlayer decodes into an OES
 * SurfaceTexture; a dedicated GL thread samples it through the
 * adjustment shader (brightness/contrast/saturation/warmth) and draws
 * fit-corrected quads onto the TextureView's own surface.
 *
 * JS drives it with reactive props (sourceUri, playing, playbackRate,
 * volume, muted, loop, seekNonce+seekMs, colour uniforms, contentFit,
 * bufferSec) and receives onPosition ticks (~4 Hz) + onError events.
 * The expo-video path remains the default whenever no colour
 * adjustment is active (see VideoPlayer.tsx), so this view only runs
 * when it adds value.
 */
@UnstableApi
class AdjustedVideoView(context: Context, appContext: AppContext) : ExpoView(context, appContext), TextureView.SurfaceTextureListener {
  val onPosition by EventDispatcher<Map<String, Any?>>()
  val onError by EventDispatcher<Map<String, Any?>>()

  private val textureView = TextureView(context).also { it.surfaceTextureListener = this }
  init { addView(textureView) }

  // --- reactive state (written on the UI thread, read on the GL thread) ---
  @Volatile var sourceUri: String? = null
    set(value) { field = value; postToGl { loadSource(value) } }
  @Volatile var playingWanted = false
    set(value) { field = value; postToGl { applyPlaying() } }
  @Volatile var playbackRate = 1f
    set(value) { field = value; postToGl { player?.setPlaybackSpeed(value) } }
  @Volatile var volumeLevel = 1f
    set(value) { field = value; postToGl { applyVolume() } }
  @Volatile var muted = false
    set(value) { field = value; postToGl { applyVolume() } }
  @Volatile var loop = false
    set(value) { field = value; postToGl { player?.repeatMode = if (value) Player.REPEAT_MODE_ALL else Player.REPEAT_MODE_OFF } }
  @Volatile var seekMs = 0.0
  @Volatile var seekNonce = 0
    set(value) { field = value; postToGl { glHandler.postDelayed({ player?.seekTo(seekMs.toLong()) }, 40) } }
  @Volatile var brightness = 0f
  @Volatile var contrast = 1f
  @Volatile var saturation = 1f
  @Volatile var warmth = 0f
  @Volatile var contentFit = "contain"
  @Volatile var bufferSec = 20
    set(value) {
      if (field == value) return
      field = value
      postToGl { recreatePlayer() }
    }

  private val glThread = HandlerThread("adjusted-video-gl").apply { start() }
  private val glHandler = Handler(glThread.looper)
  private fun postToGl(block: () -> Unit) { glHandler.post(block) }

  // GL-thread-owned state; only touched inside glHandler runnables.
  private var player: ExoPlayer? = null
  private var eglDisplay: EGLDisplay = EGL14.EGL_NO_DISPLAY
  private var eglContext: EGLContext = EGL14.EGL_NO_CONTEXT
  private var eglSurface: android.opengl.EGLSurface = EGL14.EGL_NO_SURFACE
  private var inputTexture = 0
  private var inputSurfaceTexture: SurfaceTexture? = null
  private var inputSurface: Surface? = null
  private var outputSurfaceTexture: SurfaceTexture? = null
  // Shader compilation requires the GL thread's current EGL context. Keeping
  // this nullable prevents any GL work in the view constructor on the UI thread.
  private var program: AdjustmentProgram? = null
  private var videoW = 0
  private var videoH = 0
  private var viewW = 0
  private var viewH = 0
  private var released = false
  private var positionTicker: Runnable? = null

  private fun loadSource(uri: String?) {
    val p = player ?: return
    if (uri.isNullOrEmpty()) { p.stop(); return }
    p.setMediaItem(MediaItem.fromUri(Uri.parse(uri)))
    p.prepare()
    applyPlaying()
    startTicker()
  }

  private fun applyPlaying() {
    val p = player ?: return
    if (playingWanted) p.play() else p.pause()
  }

  private fun applyVolume() {
    player?.volume = if (muted) 0f else volumeLevel
  }

  private fun buildPlayer(): ExoPlayer {
    val loadControl = DefaultLoadControl.Builder()
      .setBufferDurationsMs(
        (bufferSec.coerceIn(5, 120) * 1000), (bufferSec.coerceIn(5, 120) * 1000),
        DefaultLoadControl.DEFAULT_BUFFER_FOR_PLAYBACK_MS,
        DefaultLoadControl.DEFAULT_BUFFER_FOR_PLAYBACK_AFTER_REBUFFER_MS,
      )
      .build()
    val p = ExoPlayer.Builder(context)
      .setLoadControl(loadControl).setSeekBackIncrementMs(10_000).setSeekForwardIncrementMs(10_000)
      .build()
    p.repeatMode = if (loop) Player.REPEAT_MODE_ALL else Player.REPEAT_MODE_OFF
    p.setPlaybackSpeed(playbackRate)
    p.volume = if (muted) 0f else volumeLevel
    if (inputSurface != null) p.setVideoSurface(inputSurface)
    p.addListener(object : Player.Listener {
      override fun onVideoSizeChanged(videoSize: androidx.media3.common.VideoSize) {
        videoW = videoSize.width; videoH = videoSize.height
        postToGl {
          if (videoW > 0 && videoH > 0) inputSurfaceTexture?.setDefaultBufferSize(videoW, videoH)
          if (seekNonce > 0 && p.currentPosition == 0L) { /* initial seek handled by prop nonce */ }
          requestDraw()
        }
      }
      override fun onPlayerError(error: PlaybackException) {
        onError(mapOf("message" to (error.message ?: "playback error"), "code" to error.errorCodeName))
      }
      override fun onPlaybackStateChanged(state: Int) {
        if (state == Player.STATE_ENDED && loop) { /* repeat mode handles it */ }
      }
    })
    return p
  }

  private fun recreatePlayer() {
    if (released || outputSurfaceTexture == null) return
    val old = player
    val pos = old?.currentPosition ?: 0L
    val wasPlaying = playingWanted
    player = buildPlayer()
    sourceUri?.let { uri ->
      player?.setMediaItem(MediaItem.fromUri(Uri.parse(uri)))
      player?.prepare()
      if (pos > 0) player?.seekTo(pos)
      if (wasPlaying) player?.play()
    }
    old?.release()
    startTicker()
  }

  private fun startTicker() {
    positionTicker?.let { glHandler.removeCallbacks(it) }
    val tick = object : Runnable {
      override fun run() {
        if (released) return
        val p = player
        if (p != null) {
          onPosition(
            mapOf(
              "positionMs" to p.currentPosition.toDouble(),
              "durationMs" to if (p.duration == androidx.media3.common.C.TIME_UNSET) 0.0 else p.duration.toDouble(),
              "playing" to p.isPlaying,
              "bufferedMs" to p.bufferedPosition.toDouble(),
              "ended" to (p.playbackState == Player.STATE_ENDED),
            )
          )
        }
        glHandler.postDelayed(this, 250)
      }
    }
    positionTicker = tick
    glHandler.postDelayed(tick, 250)
  }

  // --- TextureView lifecycle ---
  override fun onSurfaceTextureAvailable(surface: SurfaceTexture, width: Int, height: Int) {
    viewW = width; viewH = height
    outputSurfaceTexture = surface
    postToGl { initGl(surface, width, height) }
  }

  override fun onSurfaceTextureSizeChanged(surface: SurfaceTexture, width: Int, height: Int) {
    viewW = width; viewH = height
    postToGl { requestDraw() }
  }

  override fun onSurfaceTextureDestroyed(surface: SurfaceTexture): Boolean {
    postToGl { releaseGl() }
    return true
  }

  override fun onSurfaceTextureUpdated(surface: SurfaceTexture) = Unit

  private fun initGl(outSurface: SurfaceTexture, width: Int, height: Int) {
    if (released) return
    try {
      // EGL first: every GL call below (texture gen, shader compile) needs a
      // current context on this thread. (Creating the OES texture before
      // eglMakeCurrent silently produced texture 0 -> black frames.)
      eglDisplay = EGL14.eglGetDisplay(EGL14.EGL_DEFAULT_DISPLAY)
      val version = IntArray(2)
      check(EGL14.eglInitialize(eglDisplay, version, 0, version, 1)) { "eglInitialize failed" }
      val attribs = intArrayOf(
        EGL14.EGL_RED_SIZE, 8, EGL14.EGL_GREEN_SIZE, 8, EGL14.EGL_BLUE_SIZE, 8, EGL14.EGL_ALPHA_SIZE, 8,
        EGL14.EGL_RENDERABLE_TYPE, EGL14.EGL_OPENGL_ES2_BIT, EGL14.EGL_NONE,
      )
      val configs = arrayOfNulls<EGLConfig>(1)
      val num = IntArray(1)
      check(EGL14.eglChooseConfig(eglDisplay, attribs, 0, configs, 0, 1, num, 0) && num[0] > 0) { "no EGL config" }
      val ctxAttribs = intArrayOf(EGL14.EGL_CONTEXT_CLIENT_VERSION, 2, EGL14.EGL_NONE)
      eglContext = EGL14.eglCreateContext(eglDisplay, configs[0], EGL14.EGL_NO_CONTEXT, ctxAttribs, 0)
      check(eglContext != EGL14.EGL_NO_CONTEXT) { "eglCreateContext failed" }
      val surfAttribs = intArrayOf(EGL14.EGL_NONE)
      eglSurface = EGL14.eglCreateWindowSurface(eglDisplay, configs[0], outSurface, surfAttribs, 0)
      check(eglSurface != EGL14.EGL_NO_SURFACE) { "eglCreateWindowSurface failed" }
      check(EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)) { "eglMakeCurrent failed" }
      program = AdjustmentProgram()

      // Input OES texture fed by the decoder (context is current now).
      val texIds = IntArray(1)
      GLES20.glGenTextures(1, texIds, 0)
      inputTexture = texIds[0]
      GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, inputTexture)
      GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR)
      GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR)
      GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE)
      GLES20.glTexParameteri(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE)
      val ist = SurfaceTexture(inputTexture)
      ist.setOnFrameAvailableListener({ requestDraw() }, glHandler)
      inputSurfaceTexture = ist
      inputSurface = Surface(ist)

      if (player == null) player = buildPlayer()
      player?.setVideoSurface(inputSurface)
      sourceUri?.let { uri ->
        player?.setMediaItem(MediaItem.fromUri(Uri.parse(uri)))
        player?.prepare()
        if (seekNonce > 0) player?.seekTo(seekMs.toLong())
        applyPlaying()
      }
      startTicker()
      requestDraw()
    } catch (e: Throwable) {
      onError(mapOf("message" to (e.message ?: "GL init failed"), "code" to "GL_INIT"))
    }
  }

  private fun requestDraw() {
    try {
      val ist = inputSurfaceTexture ?: return
      if (eglSurface == EGL14.EGL_NO_SURFACE) return
      ist.updateTexImage()
      EGL14.eglMakeCurrent(eglDisplay, eglSurface, eglSurface, eglContext)
      val w = viewW.coerceAtLeast(1); val h = viewH.coerceAtLeast(1)
      GLES20.glViewport(0, 0, w, h)
      GLES20.glClearColor(0f, 0f, 0f, 1f)
      GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT)
      val texMatrix = FloatArray(16)
      ist.getTransformMatrix(texMatrix)
      GLES20.glActiveTexture(GLES20.GL_TEXTURE0)
      GLES20.glBindTexture(GLES11Ext.GL_TEXTURE_EXTERNAL_OES, inputTexture)
      val imgAR = if (videoH > 0) videoW.toFloat() / videoH else 16f / 9f
      val viewAR = w.toFloat() / h
      val (verts, uv) = quadForFit(contentFit, imgAR, viewAR)
      program?.draw(verts, uv, texMatrix, brightness, contrast, saturation, warmth)
      EGL14.eglSwapBuffers(eglDisplay, eglSurface)
    } catch (_: Throwable) {
      // Decoder surface torn down mid-draw; next frame recovers.
    }
  }

  private fun releaseGl() {
    try {
      positionTicker?.let { glHandler.removeCallbacks(it) }
      player?.release(); player = null
      inputSurface?.release(); inputSurface = null
      inputSurfaceTexture?.release(); inputSurfaceTexture = null
      if (eglDisplay != EGL14.EGL_NO_DISPLAY) {
        EGL14.eglMakeCurrent(eglDisplay, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_SURFACE, EGL14.EGL_NO_CONTEXT)
        if (eglSurface != EGL14.EGL_NO_SURFACE) EGL14.eglDestroySurface(eglDisplay, eglSurface)
        if (eglContext != EGL14.EGL_NO_CONTEXT) EGL14.eglDestroyContext(eglDisplay, eglContext)
      }
      eglSurface = EGL14.EGL_NO_SURFACE; eglContext = EGL14.EGL_NO_CONTEXT
      outputSurfaceTexture = null
      program = null
    } catch (_: Throwable) { }
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    release()
  }

  fun release() {
    released = true
    postToGl { releaseGl() }
    glHandler.postDelayed({ glThread.quitSafely() }, 100)
  }

  private fun quadForFit(fit: String, imgAR: Float, canvasAR: Float): Pair<FloatBuffer, FloatBuffer> {
    var x0 = -1f; var x1 = 1f; var y0 = -1f; var y1 = 1f
    var u0 = 0f; var u1 = 1f; var v0 = 0f; var v1 = 1f
    when (fit) {
      "contain" -> {
        if (imgAR > canvasAR) { val half = canvasAR / imgAR; y0 = -half; y1 = half }
        else { val half = imgAR / canvasAR; x0 = -half; x1 = half }
      }
      "cover" -> {
        if (imgAR > canvasAR) { val keep = canvasAR / imgAR; u0 = (1 - keep) / 2f; u1 = (1 + keep) / 2f }
        else { val keep = imgAR / canvasAR; v0 = (1 - keep) / 2f; v1 = (1 + keep) / 2f }
      }
      "fill" -> Unit
    }
    val verts = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
    verts.put(floatArrayOf(x0, y0, x1, y0, x0, y1, x1, y1)); verts.flip()
    val uv = ByteBuffer.allocateDirect(8 * 4).order(ByteOrder.nativeOrder()).asFloatBuffer()
    uv.put(floatArrayOf(u0, v0, u1, v0, u0, v1, u1, v1)); uv.flip()
    return verts to uv
  }
}

/** Adjustment shader: OES sample -> saturation -> contrast/brightness -> warmth. */
private class AdjustmentProgram {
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
      void main() {
        gl_Position = vec4(aPos, 0.0, 1.0);
        vUV = (uTexMatrix * vec4(aUV, 0.0, 1.0)).xy;
      }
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
    GLES20.glAttachShader(program, vShader)
    GLES20.glAttachShader(program, fShader)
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
    GLES20.glShaderSource(shader, src)
    GLES20.glCompileShader(shader)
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

class AdjustedVideoModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AdjustedVideoPlayer")

    View(AdjustedVideoView::class) {
      Events("onPosition", "onError")
      Prop("sourceUri") { view: AdjustedVideoView, value: String? -> view.sourceUri = value }
      Prop("playing") { view: AdjustedVideoView, value: Boolean? -> view.playingWanted = value ?: false }
      Prop("playbackRate") { view: AdjustedVideoView, value: Double? -> view.playbackRate = (value ?: 1.0).toFloat() }
      Prop("volume") { view: AdjustedVideoView, value: Double? -> view.volumeLevel = (value ?: 1.0).toFloat() }
      Prop("muted") { view: AdjustedVideoView, value: Boolean? -> view.muted = value ?: false }
      Prop("loop") { view: AdjustedVideoView, value: Boolean? -> view.loop = value ?: false }
      Prop("seekMs") { view: AdjustedVideoView, value: Double? -> view.seekMs = value ?: 0.0 }
      Prop("seekNonce") { view: AdjustedVideoView, value: Int? -> view.seekNonce = value ?: 0 }
      Prop("brightness") { view: AdjustedVideoView, value: Double? -> view.brightness = (value ?: 0.0).toFloat() }
      Prop("contrast") { view: AdjustedVideoView, value: Double? -> view.contrast = (value ?: 1.0).toFloat() }
      Prop("saturation") { view: AdjustedVideoView, value: Double? -> view.saturation = (value ?: 1.0).toFloat() }
      Prop("warmth") { view: AdjustedVideoView, value: Double? -> view.warmth = (value ?: 0.0).toFloat() }
      Prop("contentFit") { view: AdjustedVideoView, value: String? -> view.contentFit = value ?: "contain" }
      Prop("bufferSec") { view: AdjustedVideoView, value: Int? -> view.bufferSec = value ?: 20 }
    }

    AsyncFunction("probeCodecs") { promise: Promise ->
      try {
        val result = mutableListOf<Map<String, Any>>()
        for (info in MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos) {
          val kinds = info.supportedTypes.toList()
          val name = info.name
          val hardware = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.Q) info.isHardwareAccelerated else !name.contains("OMX.google", ignoreCase = true)
          for (mime in kinds) {
            result.add(mapOf("mime" to mime, "name" to name, "hardware" to hardware))
          }
        }
        promise.resolve(result)
      } catch (e: Throwable) {
        promise.reject(expo.modules.kotlin.exception.CodedException("ERR_CODEC_PROBE", e))
      }
    }
  }
}
