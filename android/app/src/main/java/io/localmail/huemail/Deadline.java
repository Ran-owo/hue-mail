package io.localmail.huemail;

import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;
import java.util.regex.*;

final class Deadline {
  final String raw, timeZone;
  final long dueAt;
  final boolean dateOnly;
  private static final Pattern DATE =
      Pattern.compile(
          "^(\\d{4})[-/.年](\\d{1,2})[-/.月](\\d{1,2})日?(?:[T\\s]+(\\d{1,2}):(\\d\\d)(?::(\\d\\d))?)?\\s*(.*)$");
  private static final DateTimeFormatter CLOCK =
      DateTimeFormatter.ofPattern("uuuu-MM-dd HH:mm:ss", Locale.ROOT);

  // Use the saved instant, not the phone's zone or a second parse of the original text.
  static String display(long dueAt, String zone) {
    ZonedDateTime time = Instant.ofEpochMilli(dueAt).atZone(ZoneId.of(zone));
    String offset = time.getOffset().getId();
    String suffix = "UTC" + (offset.equals("Z") ? "" : offset);
    if (zone.equals("Asia/Shanghai")) suffix = "北京时间 · " + suffix;
    else if (zone.equals("-12:00")) suffix = "AoE · " + suffix;
    else if (zone.contains("/")) suffix = zone + " · " + suffix;
    return CLOCK.format(time) + "  " + suffix;
  }

  static String zone(String name) {
    String z = name.trim();
    if ("AoE".equalsIgnoreCase(z)) return "-12:00";
    if (z.matches("(?i)UTC|GMT|Z")) return "UTC";
    if (z.equals("北京时间")) return "Asia/Shanghai";
    Matcher m = Pattern.compile("(?i)^(?:UTC|GMT)?([+-])(\\d{1,2})(?::?(\\d\\d))?$").matcher(z);
    if (m.matches()) {
      String value =
          String.format(
              java.util.Locale.ROOT,
              "%s%02d:%s",
              m.group(1),
              Integer.parseInt(m.group(2)),
              m.group(3) == null ? "00" : m.group(3));
      ZoneOffset.of(value);
      return value;
    }
    if (!z.contains("/")) throw new IllegalArgumentException("时区不明确");
    return ZoneId.of(z).getId();
  }

  Deadline(String text, String fallback) {
    raw = text.trim();
    Matcher m = DATE.matcher(raw);
    if (raw.length() > 160 || !m.matches()) throw new IllegalArgumentException("请核对截止日期");
    dateOnly = m.group(4) == null;
    timeZone =
        zone(m.group(7).isEmpty() ? (fallback == null ? "Asia/Shanghai" : fallback) : m.group(7));
    LocalDateTime dt =
        LocalDateTime.of(
            Integer.parseInt(m.group(1)),
            Integer.parseInt(m.group(2)),
            Integer.parseInt(m.group(3)),
            dateOnly ? 23 : Integer.parseInt(m.group(4)),
            dateOnly ? 59 : Integer.parseInt(m.group(5)),
            dateOnly ? 59 : m.group(6) == null ? 0 : Integer.parseInt(m.group(6)));
    List<ZoneOffset> offsets = ZoneId.of(timeZone).getRules().getValidOffsets(dt);
    if (offsets.size() != 1) throw new IllegalArgumentException("该时间不存在或重复，请指定 UTC 偏移");
    dueAt = dt.toInstant(offsets.get(0)).toEpochMilli();
  }
}
