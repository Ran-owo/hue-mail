package io.localmail.huemail;

import java.time.DateTimeException;
import java.time.ZoneId;
import org.json.JSONObject;

/** Display ordinary HueSync todos without inferring a deadline from the title or note. */
final class ResearchTask {
  static boolean late(JSONObject row, long now) {
    return !row.optBoolean("done") && row.optLong("dueAt", Long.MAX_VALUE) < now;
  }

  static String status(JSONObject row, long now) {
    return row.optBoolean("done") ? "已完成" : late(row, now) ? "已逾期" : "待完成";
  }

  static String deadline(JSONObject row) {
    String text = row.optString("deadlineText");
    if (row.isNull("dueAt")) return text.isEmpty() ? "未设截止时间" : "时间待确认：" + text;
    String zone = row.isNull("timeZone") ? "UTC" : row.optString("timeZone");
    try {
      return Deadline.display(row.optLong("dueAt"), zone);
    } catch (DateTimeException unavailable) {
      return Deadline.display(row.optLong("dueAt"), "UTC");
    }
  }

  static String details(JSONObject row, ZoneId device) {
    String value = deadline(row);
    if (row.isNull("dueAt")) return value;
    String local = Deadline.display(row.optLong("dueAt"), device.getId());
    String original = row.optString("deadlineText");
    return "截止：" + value + (row.optBoolean("dateOnly") ? "（仅日期）" : "")
        + (local.equals(value) ? "" : "\n手机时间：" + local)
        + (original.isEmpty() ? "" : "\n截止原文：" + original);
  }
}
