package expo.modules.thermalpacing

import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Thermal pacing for the batch upscale runner (v1.2 phase 3).
 *
 * One tiny read per tile: PowerManager thermal headroom (0..1 against the
 * THERMAL_STATUS_SEVERE threshold) + battery temperature from the sticky
 * ACTION_BATTERY_CHANGED broadcast. Missing APIs / read failures degrade to
 * nulls — the JS side falls back to plain yields (never crashes, never
 * blocks the tile loop).
 */
class ThermalPacingModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ThermalPacing")

    AsyncFunction("readThermalAsync") { promise: expo.modules.kotlin.Promise ->
      try {
        val context = appContext.reactContext ?: throw CodedException(
          "ERR_NO_CONTEXT",
          IllegalStateException("react context unavailable")
        )
        promise.resolve(read(context))
      } catch (e: Throwable) {
        promise.reject(CodedException("ERR_THERMAL_READ", e))
      }
    }
  }

  private fun read(context: Context): Map<String, Any?> {
    val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
    val headroom: Double? = if (pm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      // Headroom to SEVERE: >= 1.0 means we may push; <= 0 means stop.
      val h = pm.getThermalHeadroom(PowerManager.THERMAL_STATUS_SEVERE)
      if (h.isNaN() || h < 0f) null else h.coerceIn(0f, 2f).toDouble()
    } else {
      null
    }

    val intent: Intent? = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val tempC: Double? = intent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Int.MIN_VALUE)
      ?.takeIf { it != Int.MIN_VALUE }
      ?.let { it / 10.0 }

    return mapOf(
      "headroom" to headroom,
      "batteryTempC" to tempC,
      "thermalStatus" to (pm?.let { it.currentThermalStatus } ?: -1)
    )
  }
}
