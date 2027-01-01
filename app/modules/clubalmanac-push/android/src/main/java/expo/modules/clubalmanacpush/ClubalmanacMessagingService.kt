package expo.modules.clubalmanacpush

import android.content.Context
import android.content.Intent
import android.util.AtomicFile
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import java.io.File

// WP60, invariant 4: Android kan zich zonder internet niet afmelden bij
// Firebase. Elk bericht komt langs deze service, ook met de app dicht. Staat
// dit toestel uit, dan gooit hij het weg.
//
// Bewust niet de ontvanger van Firebase uitzetten (setComponentEnabledSetting):
// dan houdt Google Play het bericht vast en geeft het minuten later alsnog af,
// ook als er intussen iemand anders is ingelogd. Dat vasthouden gebeurt ook bij
// een gedwongen gestopte app; daarom telt ook wanneer een bericht is verstuurd.
class ClubalmanacMessagingService : ExpoFirebaseMessagingService() {
  override fun handleIntent(intent: Intent) {
    // Een nieuw token is geen bericht.
    if (intent.action != NEW_TOKEN && !wanted(intent)) return
    super.handleIntent(intent)
  }

  private fun wanted(intent: Intent): Boolean {
    val since = Receiving.sinceAtMost(this, System.currentTimeMillis()) ?: return false
    val sentAt = intent.extras?.let { RemoteMessage(it).sentTime } ?: 0L
    return sentAt == 0L || sentAt >= since - CLOCK_MARGIN_MS
  }

  private companion object {
    const val NEW_TOKEN = "com.google.firebase.messaging.NEW_TOKEN"
    // De klok van het toestel loopt niet precies gelijk met die van Google.
    const val CLOCK_MARGIN_MS = 15_000L
  }
}

/**
 * Sinds wanneer dit toestel aan staat; 0 is uit, niets of onleesbaar ook. Op
 * schijf: blijft na afsluiten, een herstart en een update. In `noBackupFilesDir`,
 * want Android neemt die map nooit mee in een reservekopie of naar een ander
 * toestel.
 */
internal object Receiving {
  private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "clubalmanac-push"))

  @Synchronized
  fun since(context: Context): Long? =
    runCatching { String(file(context).readFully()).toLong() }.getOrNull()?.takeIf { it > 0L }

  @Synchronized
  fun set(context: Context, receiving: Boolean) = write(context, if (receiving) System.currentTimeMillis() else 0L)

  /**
   * Liep de klok voor bij het aanzetten, dan ligt dat moment nog in de toekomst
   * en zou elk bericht te oud lijken. Dan telt vanaf nu.
   */
  @Synchronized
  fun sinceAtMost(context: Context, now: Long): Long? {
    val since = since(context) ?: return null
    if (since <= now) return since
    // Niet te bewaren: dan zoekt het volgende bericht het opnieuw uit.
    runCatching { write(context, now) }
    return now
  }

  // Meteen op schijf: na uitloggen kan de app direct stoppen.
  private fun write(context: Context, value: Long) {
    val file = file(context)
    val out = file.startWrite()
    try {
      out.write(value.toString().toByteArray())
      file.finishWrite(out)
    } catch (e: Exception) {
      file.failWrite(out)
      throw e
    }
    check((since(context) ?: 0L) == value) { "Niet opgeslagen." }
  }
}
