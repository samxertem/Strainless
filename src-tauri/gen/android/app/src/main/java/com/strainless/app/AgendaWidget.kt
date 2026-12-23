package com.strainless.app

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.text.format.DateUtils
import android.view.View
import android.widget.RemoteViews
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

/**
 * Home screen: the next class and the next three deadlines. The app leaves two weeks of both here
 * (src/lib/widget.ts), so the widget can move on by itself without opening the database.
 */
class AgendaWidget : AppWidgetProvider() {
  override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = draw(context, manager, ids)

  companion object {
    private const val DATA = "data"
    private val DUE_ROWS = arrayOf(R.id.due_row_1, R.id.due_row_2, R.id.due_row_3)
    private val DUE_TITLES = arrayOf(R.id.due_title_1, R.id.due_title_2, R.id.due_title_3)
    private val DUE_DAYS = arrayOf(R.id.due_day_1, R.id.due_day_2, R.id.due_day_3)

    private fun store(context: Context) = context.getSharedPreferences("widget", Context.MODE_PRIVATE)

    fun save(context: Context, data: String) {
      store(context).edit().putString(DATA, data).apply()
      val manager = AppWidgetManager.getInstance(context)
      draw(context, manager, manager.getAppWidgetIds(ComponentName(context, AgendaWidget::class.java)))
    }

    private fun draw(context: Context, manager: AppWidgetManager, ids: IntArray) {
      if (ids.isEmpty()) return
      val views = RemoteViews(context.packageName, R.layout.agenda_widget)
      val open = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      views.setOnClickPendingIntent(R.id.widget, PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_IMMUTABLE))

      val now = System.currentTimeMillis()
      val data = runCatching { JSONObject(store(context).getString(DATA, null) ?: "{}") }.getOrDefault(JSONObject())
      val words = data.optJSONObject("words") ?: JSONObject()
      val days = Days(words, now)
      val next = data.optJSONArray("classes").objects().firstOrNull { it.getLong("end") > now }
      val due = data.optJSONArray("due").objects().filter { it.getLong("until") > now }.take(DUE_ROWS.size)

      views.setTextViewText(R.id.class_label, words.optString("nextClass", context.getString(R.string.widget_next_class)))
      views.setTextViewText(R.id.due_label, words.optString("due", context.getString(R.string.widget_due)))
      if (next == null) {
        views.setTextViewText(R.id.class_name, words.optString("noClass", context.getString(R.string.widget_open)))
        views.setViewVisibility(R.id.class_time, View.GONE)
      } else {
        views.setTextViewText(R.id.class_name, next.getString("name"))
        views.setTextViewText(R.id.class_time, "${days.name(next.getLong("start"))} ${next.getString("time")}")
        views.setViewVisibility(R.id.class_time, View.VISIBLE)
      }
      views.setTextViewText(R.id.due_none, words.optString("nothingDue"))
      views.setViewVisibility(R.id.due_none, if (due.isEmpty()) View.VISIBLE else View.GONE)
      for (i in DUE_ROWS.indices) {
        val item = due.getOrNull(i)
        views.setViewVisibility(DUE_ROWS[i], if (item == null) View.GONE else View.VISIBLE)
        if (item == null) continue
        views.setTextViewText(DUE_TITLES[i], item.getString("title"))
        views.setTextViewText(DUE_DAYS[i], days.name(item.getLong("at")))
      }
      manager.updateAppWidget(ids, views)

      // Look again when something shown is over, and at midnight, when "tomorrow" becomes "today".
      // Doesn't wake the phone; the half-hourly update in xml/agenda_widget.xml is the safety net.
      val change = (listOfNotNull(next?.getLong("end")) + due.map { it.getLong("until") } + days.midnight).min()
      val update = Intent(context, AgendaWidget::class.java).setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
        .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
      val later = PendingIntent.getBroadcast(context, 1, update, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
      (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).set(AlarmManager.RTC, change + 1000, later)
    }

    private fun JSONArray?.objects(): List<JSONObject> = if (this == null) emptyList() else List(length()) { getJSONObject(it) }
  }

  /** "Today", "Tomorrow" or "Mon 4 Jan", in the app's language. */
  private class Days(private val words: JSONObject, now: Long) {
    val midnight: Long = Calendar.getInstance().apply {
      timeInMillis = now
      set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
      add(Calendar.DAY_OF_MONTH, 1)
    }.timeInMillis
    private val format = SimpleDateFormat("EEE d MMM", Locale.forLanguageTag(words.optString("language", "en")))

    fun name(time: Long): String = when {
      DateUtils.isToday(time) -> words.optString("today")
      time >= midnight && DateUtils.isToday(time - DateUtils.DAY_IN_MILLIS) -> words.optString("tomorrow")
      else -> format.format(Date(time))
    }
  }
}
