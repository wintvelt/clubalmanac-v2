package expo.modules.clubalmanacpush

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// WP60 §A4: of dit toestel meldingen toont (ClubalmanacMessagingService.kt).
class ClubalmanacPushModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("ClubalmanacPush")

    AsyncFunction("setReceiving") { receiving: Boolean ->
      Receiving.set(context, receiving)
    }

    AsyncFunction("isReceiving") {
      Receiving.since(context) != null
    }
  }
}
