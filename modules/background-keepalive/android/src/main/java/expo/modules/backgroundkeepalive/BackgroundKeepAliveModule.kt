package expo.modules.backgroundkeepalive

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Debug
import android.os.PowerManager
import android.provider.Settings
import androidx.core.content.ContextCompat
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * JS boundary for the background keep-alive foreground service.
 *
 * Every function is fail-soft at the JS layer: start can throw
 * (ForegroundServiceStartNotAllowedException when the app is already in the
 * background on Android 12+, SecurityException for missing permission) and
 * the caller logs it and continues foreground-only, exactly like the
 * pre-service behaviour.
 */
class BackgroundKeepAliveModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BackgroundKeepAlive")
    Events("onKeepAliveStopped")

    OnCreate {
      KeepAliveEvents.listener = { reason ->
        sendEvent("onKeepAliveStopped", mapOf("reason" to reason))
      }
    }
    OnDestroy {
      KeepAliveEvents.listener = null
    }

    AsyncFunction("startAsync") { options: Map<String, Any>, promise: Promise ->
      try {
        val context = reactContext()
        val intent = KeepAliveService.serviceIntent(
          context,
          KeepAliveService.ACTION_START,
          options["title"] as? String,
          options["text"] as? String
        )
        ContextCompat.startForegroundService(context, intent)
        promise.resolve(mapOf("started" to true))
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_FGS_START", e))
      }
    }

    AsyncFunction("updateAsync") { options: Map<String, Any>, promise: Promise ->
      try {
        val context = reactContext()
        val progress = (options["progress"] as? Number)?.toInt() ?: -1
        val intent = KeepAliveService.serviceIntent(
          context,
          if (KeepAliveService.running) KeepAliveService.ACTION_UPDATE else KeepAliveService.ACTION_START,
          options["title"] as? String,
          options["text"] as? String,
          progress
        )
        if (KeepAliveService.running) {
          context.startService(intent)
        } else {
          ContextCompat.startForegroundService(context, intent)
        }
        promise.resolve(mapOf("updated" to true))
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_FGS_UPDATE", e))
      }
    }

    AsyncFunction("stopAsync") { promise: Promise ->
      try {
        val context = reactContext()
        val intent = KeepAliveService.serviceIntent(
          context,
          KeepAliveService.ACTION_STOP,
          null,
          null
        )
        context.stopService(intent)
        promise.resolve(mapOf("stopped" to true))
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_FGS_STOP", e))
      }
    }

    AsyncFunction("isRunningAsync") { promise: Promise ->
      promise.resolve(KeepAliveService.running)
    }

    /**
     * Device memory snapshot for the JS memory limiter: available/total RAM,
     * the system's own low-memory threshold, the per-process my-memory-state
     * (importance + trim level) and native heap footprint. Values are bytes
     * (Longs) so the JS side can budget heavy work against real headroom
     * instead of guessing.
     */
    AsyncFunction("readMemoryAsync") { promise: Promise ->
      try {
        val context = reactContext()
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        am.getMemoryInfo(memInfo)
        val myState = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(myState)
        // trimMemoryLevel is not part of the public compile SDK surface, so
        // read it reflectively; -1 (unknown) simply disables trim signals.
        val trimLevel = try {
          ActivityManager.RunningAppProcessInfo::class.java
            .getField("trimMemoryLevel")
            .getInt(myState)
        } catch (_: Throwable) {
          -1
        }
        promise.resolve(
          mapOf(
            "availMemBytes" to memInfo.availMem,
            "totalMemBytes" to memInfo.totalMem,
            "thresholdBytes" to memInfo.threshold,
            "lowMemory" to memInfo.lowMemory,
            "trimLevel" to trimLevel,
            "importance" to myState.importance,
            "nativeHeapBytes" to Debug.getNativeHeapAllocatedSize()
          )
        )
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_MEMORY_READ", e))
      }
    }

    /**
     * Timer-independent sleep: runs on the module thread pool, so pacing
     * delays resolve even while the Android activity is paused (the RN
     * setTimeout stall that wedges JS loops in the background).
     */
    AsyncFunction("delayAsync") { ms: Double, promise: Promise ->
      try {
        val waitMs = ms.toLong().coerceIn(0L, MAX_DELAY_MS)
        if (waitMs > 0) Thread.sleep(waitMs)
        promise.resolve(null)
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_DELAY", e))
      }
    }

    /**
     * Opens the system dialog that exempts PVVault from battery optimization
     * (falls back to the optimization settings list when already exempt or
     * the direct request is unavailable). Returns the pre-state so the UI
     * can explain what happened.
     */
    AsyncFunction("openBatteryExemptionAsync") { promise: Promise ->
      try {
        val context = reactContext()
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val exempt = pm?.isIgnoringBatteryOptimizations(context.packageName) ?: false
        val intent = if (!exempt) {
          Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
            data = Uri.parse("package:${context.packageName}")
          }
        } else {
          Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        promise.resolve(mapOf("exempt" to exempt, "opened" to true))
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_BATTERY_SETTINGS", e))
      }
    }

    /** Opens PVVault's notification settings (Android 13+ POST_NOTIFICATIONS opt-in lives here). */
    AsyncFunction("openNotificationSettingsAsync") { promise: Promise ->
      try {
        val context = reactContext()
        val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
          putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        try {
          context.startActivity(intent)
        } catch (_: Throwable) {
          context.startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
              data = Uri.parse("package:${context.packageName}")
              addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
          )
        }
        promise.resolve(mapOf("opened" to true))
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_NOTIFICATION_SETTINGS", e))
      }
    }
  }

  private fun reactContext() = appContext.reactContext ?: throw CodedException(
    "ERR_NO_CONTEXT",
    IllegalStateException("react context unavailable")
  )

  companion object {
    private const val MAX_DELAY_MS = 10 * 60 * 1000L
  }
}
