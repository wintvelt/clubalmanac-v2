package expo.modules.clubalmanacpush

import android.content.Context
import android.content.Intent
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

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
    val since = Receiving.since(this) ?: return false
    val sentAt = intent.extras?.let { RemoteMessage(it).sentTime } ?: 0L
    return sentAt == 0L || sentAt >= since - CLOCK_MARGIN_MS
  }

  private companion object {
    const val NEW_TOKEN = "com.google.firebase.messaging.NEW_TOKEN"
    // De klok van het toestel loopt niet precies gelijk met die van Google.
    const val CLOCK_MARGIN_MS = 15_000L
  }
}

/** Op schijf: blijft na afsluiten, een herstart en een update. Nooit gezet is uit. */
internal object Receiving {
  private const val SINCE = "since"

  private fun prefs(context: Context) = context.getSharedPreferences("clubalmanac-push", Context.MODE_PRIVATE)

  /** Sinds wanneer dit toestel aan staat, of null als het uit staat. */
  fun since(context: Context): Long? = prefs(context).getLong(SINCE, 0L).takeIf { it > 0L }

  // commit, niet apply: na uitloggen kan de app meteen stoppen.
  fun set(context: Context, receiving: Boolean) {
    val editor = prefs(context).edit()
    if (receiving) editor.putLong(SINCE, System.currentTimeMillis()) else editor.remove(SINCE)
    check(editor.commit()) { "Niet opgeslagen." }
  }
}
