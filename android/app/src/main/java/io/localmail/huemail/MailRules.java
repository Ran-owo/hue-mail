package io.localmail.huemail;

import java.util.*;
import java.util.regex.*;

/** Local heuristics. Never send a subject, a code, or a body to a classification service. */
final class MailRules {
  static final String CODE = "验证码", DELIVERY = "快递", SCHOOL = "教务";
  private static final String KEY =
      "(?:验证码|校验码|动态码|动态口令|一次性密码|verification code|security code|log[ -]?in code|one[ -]time"
          + " (?:code|password)|\\botp\\b)";
  private static final Pattern BEFORE =
      Pattern.compile(
          KEY + "[^0-9\\n]{0,28}(?<![a-z0-9])([0-9]{4,8})(?![a-z0-9])", Pattern.CASE_INSENSITIVE);
  private static final Pattern AFTER =
      Pattern.compile(
          "(?<![a-z0-9])([0-9]{4,8})(?![a-z0-9])[^0-9\\n]{0,28}" + KEY, Pattern.CASE_INSENSITIVE);
  private static final Pattern OTP = Pattern.compile(KEY, Pattern.CASE_INSENSITIVE);
  private static final Pattern LOGISTICS =
      Pattern.compile(
          "快递|取件|驿站|包裹|提货码|菜鸟|顺丰|中通|圆通|已签收|派送|快件|parcel|shipment|delivery",
          Pattern.CASE_INSENSITIVE);
  private static final Pattern ACADEMIC =
      Pattern.compile(
          "教务|选课|补考|调课|考试安排|课表|学分|学籍|成绩|开课|教学办|学工处|教材|培养方案|学期注册|缓考|academic affairs|registrar",
          Pattern.CASE_INSENSITIVE);

  static String code(String subject, String body) {
    String s =
        Mailbox.snippet(subject)
            + " "
            + (body == null
                ? ""
                : body.substring(0, Math.min(8000, body.length())).replace('\n', ' '));
    for (Pattern p : new Pattern[] {BEFORE, AFTER}) {
      Matcher m = p.matcher(s);
      if (m.find()) return m.group(1);
    }
    if (OTP.matcher(subject).find() && body != null) {
      Matcher m = Pattern.compile("^\\s*([0-9]{4,8})\\s*(?:$|[。.,，])").matcher(body);
      if (m.find()) return m.group(1);
    }
    return "";
  }

  static String category(Mailbox.Item m) {
    String s = m.sender + " " + m.email + " " + m.subject + " " + m.snippet;
    if (OTP.matcher(s).find()) return CODE;
    if (LOGISTICS.matcher(s).find()) return DELIVERY;
    if (ACADEMIC.matcher(s).find()) return SCHOOL;
    return "";
  }

  static String id(Mailbox.Item item) {
    return item.folder + ":" + item.validity + ":" + item.uid;
  }

  static final class Delta {
    long validity, high;
    int unread;

    Delta(long generation, long prior, Mailbox.Page page) {
      validity = page.generation;
      if (validity <= 0 && !page.items.isEmpty()) validity = page.items.get(0).validity;
      boolean same = validity > 0 && generation == validity;
      high = same ? prior : 0;
      for (Mailbox.Item m : page.items) {
        if (!Mailbox.IN.equals(m.folder) || m.validity != validity) continue;
        high = Math.max(high, m.uid);
        if (same && m.uid > prior && m.unread) unread++;
      }
    }
  }
}
