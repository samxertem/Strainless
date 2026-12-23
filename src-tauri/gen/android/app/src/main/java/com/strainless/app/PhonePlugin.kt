package com.strainless.app

import android.app.Activity
import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import androidx.core.content.IntentCompat
import androidx.core.view.WindowCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import kotlin.concurrent.thread

@InvokeArg
class OpenFileArgs {
  lateinit var path: String
}

@InvokeArg
class BarArgs {
  lateinit var color: String
  var dark: Boolean = false
}

@InvokeArg
class SaveBackupArgs {
  lateinit var path: String
  lateinit var folder: String
  var keep: Int = 4
}

@InvokeArg
class CopyOutArgs {
  lateinit var path: String
  lateinit var target: String
}

@InvokeArg
class WidgetArgs {
  lateinit var data: String
}

@InvokeArg
class NearbyArgs {
  var ask: Boolean = false
}

private const val LOCAL_NETWORK = "android.permission.ACCESS_LOCAL_NETWORK"

/** What needs Android itself. Called from src-tauri/src/phone.rs. */
@TauriPlugin(permissions = [Permission(strings = [LOCAL_NETWORK], alias = "nearby")])
class PhonePlugin(private val activity: Activity) : Plugin(activity) {
  /** Files another app shared, until the page asks for them. */
  private val shared = mutableListOf<String>()

  /** Lets answers to "is anyone there?" through on Wi-Fi, only while the app is on screen. */
  private val multicast by lazy {
    (activity.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager)
      .createMulticastLock("strainless").apply { setReferenceCounted(false) }
  }
  private var listening = false

  override fun load(webView: WebView) {
    // Board photos of earlier sessions; the app keeps its own copy of each.
    thread { activity.getExternalFilesDir(Environment.DIRECTORY_PICTURES)?.listFiles()?.forEach { it.delete() } }
    // Reopened from the list of recent apps, Android hands over the old intent again.
    if (activity.intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) receive(activity.intent)
  }

  override fun onNewIntent(intent: Intent) = receive(intent)

  override fun onResume() {
    if (listening) multicast.acquire()
  }

  override fun onPause() {
    if (listening) multicast.release()
  }

  /** Only addresses of other apps: a "shared" path into this app's own folder would be a trick. */
  private fun receive(intent: Intent) {
    val uris = when (intent.action) {
      Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
      Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java).orEmpty()
      else -> return
    }
    shared += uris.filter { it.scheme == "content" && it.authority?.startsWith(activity.packageName) == false }.map { it.toString() }
  }

  @Command
  fun takeShared(invoke: Invoke) {
    val files = JSArray(shared.toList())
    shared.clear()
    invoke.resolve(JSObject().put("files", files))
  }

  /** The system's folder picker. The app may write there from now on, also after a restart. */
  @Command
  fun pickBackupFolder(invoke: Invoke) {
    val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
      Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
    startActivityForResult(invoke, Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(flags), "backupFolderPicked")
  }

  @ActivityCallback
  fun backupFolderPicked(invoke: Invoke, result: ActivityResult) {
    val folder = result.data?.data
    if (result.resultCode != Activity.RESULT_OK || folder == null) return invoke.resolve(JSObject())
    try {
      BackupFolder(activity, folder).keepAccess()
      invoke.resolve(JSObject().put("folder", folder.toString()))
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Could not use this folder")
    }
  }

  @Command
  fun saveBackup(invoke: Invoke) {
    val args = invoke.parseArgs(SaveBackupArgs::class.java)
    thread {
      try {
        BackupFolder(activity, Uri.parse(args.folder)).save(File(args.path), args.keep)
        invoke.resolve()
      } catch (e: Exception) {
        invoke.reject(e.message ?: "Could not write the backup")
      }
    }
  }

  /** Through Android's own stream: after writing any other way, the Files app shows the file as empty. */
  @Command
  fun copyOut(invoke: Invoke) {
    val args = invoke.parseArgs(CopyOutArgs::class.java)
    thread {
      try {
        activity.contentResolver.write(File(args.path), Uri.parse(args.target))
        invoke.resolve()
      } catch (e: Exception) {
        invoke.reject(e.message ?: "Could not write the file")
      }
    }
  }

  @Command
  fun updateWidget(invoke: Invoke) {
    AgendaWidget.save(activity, invoke.parseArgs(WidgetArgs::class.java).data)
    invoke.resolve()
  }

  /** Android 17 asks before an app may talk to other devices on the Wi-Fi. */
  @Command
  fun nearby(invoke: Invoke) {
    if (nearbyAllowed()) startListening(invoke)
    else if (invoke.parseArgs(NearbyArgs::class.java).ask) requestPermissionForAlias("nearby", invoke, "nearbyAnswered")
    else invoke.resolve(JSObject().put("allowed", false))
  }

  @PermissionCallback
  fun nearbyAnswered(invoke: Invoke) {
    if (nearbyAllowed()) startListening(invoke) else invoke.resolve(JSObject().put("allowed", false))
  }

  private fun nearbyAllowed() =
    Build.VERSION.SDK_INT < 37 || activity.checkSelfPermission(LOCAL_NETWORK) == PackageManager.PERMISSION_GRANTED

  private fun startListening(invoke: Invoke) {
    listening = true
    multicast.acquire()
    invoke.resolve(JSObject().put("allowed", true))
  }

  @Command
  fun open(invoke: Invoke) {
    try {
      val file = File(invoke.parseArgs(OpenFileArgs::class.java).path)
      val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file)
      val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase())
      val view = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, mime ?: "*/*")
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      activity.startActivity(Intent.createChooser(view, null))
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Could not open the file")
    }
  }

  /** Colours the strips behind the status and navigation bars like the page, which has its own theme setting. */
  @Command
  fun setBars(invoke: Invoke) {
    val args = invoke.parseArgs(BarArgs::class.java)
    activity.runOnUiThread {
      val window = activity.window
      window.decorView.setBackgroundColor(Color.parseColor(args.color))
      WindowCompat.getInsetsController(window, window.decorView).apply {
        isAppearanceLightStatusBars = !args.dark
        isAppearanceLightNavigationBars = !args.dark
      }
      invoke.resolve()
    }
  }

  /** Whether reminders may fire on the minute. Android 12 and later let the user decide. */
  @Command
  fun exactAlarms(invoke: Invoke) {
    val alarms = activity.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    invoke.resolve(JSObject().put("allowed", allowed))
  }

  /** Opens the system page with the switch for it. */
  @Command
  fun askExactAlarms(invoke: Invoke) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        activity.startActivity(
          Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${activity.packageName}"))
        )
      }
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Could not open the system settings")
    }
  }
}
