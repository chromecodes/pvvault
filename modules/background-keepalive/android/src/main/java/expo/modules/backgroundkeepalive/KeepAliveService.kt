package expo.modules.backgroundkeepalive

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat

/**
 * Foreground service that keeps the PVVault process alive (and the CPU awake)
 * while imports, indexing, story building or enhancement run in the
 * background.
 *
 * Type `dataSync` (Android 14+): requires FOREGROUND_SERVICE_DATA_SYNC and is
 * subject to the Android 15+ per-day timeout, handled in [onTimeout].
 * START_NOT_STICKY: never resurrect as a zombie after a kill — the JS queues
 * re-acquire the service on the next launch/foreground kick.
 */
class KeepAliveService : Service() {

  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopForeground(STOP_FOREGROUND_REMOVE)
      stopSelf()
      return START_NOT_STICKY
    }

    val title = intent?.getStringExtra(EXTRA_TITLE) ?: DEFAULT_TITLE
    val text = intent?.getStringExtra(EXTRA_TEXT) ?: DEFAULT_TEXT
    val progress = intent?.getIntExtra(EXTRA_PROGRESS, -1) ?: -1

    ensureChannel()
    val notification = buildNotification(applicationContext, title, text, progress)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ServiceCompat.startForeground(
        this,
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    acquireWakeLock()
    running = true
    return START_NOT_STICKY
  }

  /**
   * Android 15+ calls this when the dataSync foreground-service time quota is
   * exhausted. The contract is to move to background/stopped promptly.
   */
  override fun onTimeout(startId: Int) {
    running = false
    KeepAliveEvents.notifyStopped("timeout")
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf(startId)
  }

  override fun onDestroy() {
    releaseWakeLock()
    val wasRunning = running
    running = false
    if (wasRunning) KeepAliveEvents.notifyStopped("stopped")
    super.onDestroy()
  }

  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) return
    val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PVVault:BackgroundWork").apply {
      setReferenceCounted(false)
      acquire()
    }
  }

  private fun releaseWakeLock() {
    try {
      wakeLock?.release()
    } catch (_: Throwable) {
    }
    wakeLock = null
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (nm.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Background work",
      NotificationManager.IMPORTANCE_LOW
    ).apply {
      description = "Shows while imports, indexing, enhancing or story building run in the background"
      setShowBadge(false)
    }
    nm.createNotificationChannel(channel)
  }

  companion object {
    const val ACTION_START = "expo.modules.backgroundkeepalive.START"
    const val ACTION_UPDATE = "expo.modules.backgroundkeepalive.UPDATE"
    const val ACTION_STOP = "expo.modules.backgroundkeepalive.STOP"
    const val EXTRA_TITLE = "title"
    const val EXTRA_TEXT = "text"
    const val EXTRA_PROGRESS = "progress"
    const val CHANNEL_ID = "background_work"
    const val NOTIFICATION_ID = 20240
    const val DEFAULT_TITLE = "PVVault"
    const val DEFAULT_TEXT = "Working in the background…"

    @Volatile
    var running: Boolean = false

    fun serviceIntent(
      context: Context,
      action: String,
      title: String?,
      text: String?,
      progress: Int = -1
    ): Intent {
      return Intent(context, KeepAliveService::class.java).apply {
        this.action = action
        if (title != null) putExtra(EXTRA_TITLE, title)
        if (text != null) putExtra(EXTRA_TEXT, text)
        putExtra(EXTRA_PROGRESS, progress)
      }
    }

    fun buildNotification(context: Context, title: String, text: String, progress: Int): Notification {
      val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      val contentIntent = launchIntent?.let { raw ->
        val intent = Intent(raw).apply {
          flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        PendingIntent.getActivity(
          context,
          0,
          intent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
      }
      val iconRes = context.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.stat_sys_upload
      val builder = NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(iconRes)
        .setContentTitle(title)
        .setContentText(text)
        .setOngoing(true)
        .setShowWhen(false)
        .setOnlyAlertOnce(true)
        .setContentIntent(contentIntent)
      if (progress in 0..100) {
        builder.setProgress(100, progress, false)
      } else {
        builder.setProgress(0, 0, false)
      }
      return builder.build()
    }
  }
}

/**
 * Bridge from the Service (which outlives any single module call) back to the
 * Expo module so the JS side hears about timeouts/system stops promptly.
 */
object KeepAliveEvents {
  @Volatile
  var listener: ((reason: String) -> Unit)? = null

  fun notifyStopped(reason: String) {
    try {
      listener?.invoke(reason)
    } catch (_: Throwable) {
    }
  }
}
