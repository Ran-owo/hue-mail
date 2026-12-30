package io.localmail.huemail;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.text.Normalizer;
import java.util.*;
import java.util.regex.*;
import org.json.*;

/**
 * One instance per serialized account operation. Storage commits are atomic, never UI-thread IO.
 */
final class HueSync {
  interface Storage {
    String read() throws Exception;

    void write(String text) throws Exception;
  }

  final String account;
  private final JSONObject state, records, dirty;
  private final Storage disk;
  static final int MAX_WIRE = 32768;
  private static final Pattern UUID_PATTERN =
      Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");
  static final Pattern MID = Pattern.compile("^<([^<>\\s@]+)@([^<>\\s@]+)>$");

  static String mid(String input) {
    if (input == null || input.length() > 998) return null;
    Matcher m = MID.matcher(input.trim());
    if (!m.matches() || m.group(2).matches("(?i)no-id|huemail")) return null;
    return "<" + m.group(1) + "@" + m.group(2).toLowerCase(Locale.ROOT) + ">";
  }

  static String stable(String... parts) throws Exception {
    byte[] b =
        MessageDigest.getInstance("SHA-256")
            .digest(
                Normalizer.normalize(String.join("\0", parts), Normalizer.Form.NFC)
                    .getBytes(StandardCharsets.UTF_8));
    b[6] = (byte) (0x80 | (b[6] & 15));
    b[8] = (byte) (0x80 | (b[8] & 63));
    java.nio.ByteBuffer buf = java.nio.ByteBuffer.wrap(b);
    return new UUID(buf.getLong(), buf.getLong()).toString();
  }

  HueSync(String address, Storage store) throws Exception {
    if (!Mailbox.school(address)) throw new IllegalArgumentException("仅支持学校主域邮箱");
    account = address.toLowerCase(Locale.ROOT);
    disk = store;
    String raw = store.read();
    if (raw == null)
      state =
          new JSONObject()
              .put("account", account)
              .put("deviceId", UUID.randomUUID().toString())
              .put("cursor", "")
              .put("events", new JSONObject())
              .put("dirty", new JSONObject());
    else state = new JSONObject(raw);
    if (!account.equals(state.getString("account"))) throw new IllegalStateException("账号不一致");
    records = state.getJSONObject("events");
    dirty = state.getJSONObject("dirty");
  }

  static boolean newer(JSONObject a, JSONObject b) throws JSONException {
    if (b == null) return true;
    int c = Long.compare(a.getLong("updatedAt"), b.getLong("updatedAt"));
    if (c == 0) c = a.getString("deviceId").compareTo(b.getString("deviceId"));
    if (c == 0) c = a.getString("eventId").compareTo(b.getString("eventId"));
    return c > 0;
  }

  static boolean field(JSONObject o, String k, int max) throws JSONException {
    return o.get(k) instanceof String && o.getString(k).length() <= max;
  }

  static boolean integer(JSONObject o, String k) throws JSONException {
    return o.get(k) instanceof Number
        && Math.abs(o.getDouble(k)) <= 9007199254740991d
        && o.getDouble(k) == o.getLong(k);
  }

  static boolean valid(JSONObject e, String who) {
    try {
      if (!Mailbox.school(who)
          || !integer(e, "v")
          || e.getInt("v") != 1
          || !who.equals(e.getString("account"))
          || !integer(e, "updatedAt")
          || e.getLong("updatedAt") <= 0
          || e.getLong("updatedAt") > System.currentTimeMillis() + 86400000) return false;
      for (String k : new String[] {"deviceId", "eventId", "id"})
        if (!UUID_PATTERN.matcher(e.getString(k)).matches()) return false;
      String id = e.getString("id"), kind = e.getString("kind");
      if (!Arrays.asList("todo", "project", "link", "bookmark", "target").contains(kind)
          || !e.has("data")) return false;
      if (e.isNull("data")) return !"project".equals(kind);
      JSONObject d = e.getJSONObject("data");
      String p = d.getString("project");
      if (!field(d, "project", 60)
          || !p.trim().equals(p)
          || p.indexOf(0) >= 0
          || (!kind.equals("todo") && p.isEmpty())) return false;
      if (kind.equals("project")) return stable(who, kind, p).equals(id);
      if (kind.equals("bookmark"))
        return field(d, "title", 1000)
            && !d.getString("title").isEmpty()
            && field(d, "paperId", 200)
            && !d.getString("paperId").isEmpty()
            && field(d, "landingUrl", 2048)
            && d.getString("landingUrl").matches("(?i)https://\\S+")
            && field(d, "doi", 300)
            && stable(
                    who,
                    kind,
                    p,
                    d.getString("doi").isEmpty() ? d.getString("paperId") : d.getString("doi"))
                .equals(id);
      if (kind.equals("target"))
        return field(d, "name", 300)
            && !d.getString("name").isEmpty()
            && d.getString("issn").matches("\\d{4}-\\d{3}[\\dX]")
            && d.getString("journalId").matches("[a-zA-Z0-9_-]{1,120}")
            && stable(who, kind, p, d.getString("journalId")).equals(id);
      if (!d.has("messageId")) return false;
      String mail = d.isNull("messageId") ? null : d.getString("messageId");
      if (mail != null && !mail.equals(mid(mail))) return false;
      if (kind.equals("link")) return mail != null && stable(who, kind, p, mail).equals(id);
      if (!d.has("timeZone") || !d.has("dueAt")) return false;
      if (!d.isNull("timeZone")
          && !Deadline.zone(d.getString("timeZone")).equals(d.getString("timeZone"))) return false;
      return field(d, "title", 200)
          && !d.getString("title").trim().isEmpty()
          && field(d, "note", 500)
          && field(d, "deadlineText", 160)
          && d.get("dateOnly") instanceof Boolean
          && d.get("done") instanceof Boolean
          && integer(d, "createdAt")
          && d.getLong("createdAt") > 0
          && (d.isNull("dueAt")
              || integer(d, "dueAt") && Math.abs(d.getDouble("dueAt")) <= 8640000000000000d);
    } catch (Exception invalid) {
      return false;
    }
  }

  static byte[] encode(JSONObject e, String account) throws Exception {
    if (!valid(e, account)) throw new IllegalArgumentException("同步记录无效");
    String body =
        Base64.getMimeEncoder().encodeToString(e.toString().getBytes(StandardCharsets.UTF_8));
    java.text.SimpleDateFormat fmt =
        new java.text.SimpleDateFormat("EEE, dd MMM yyyy HH:mm:ss Z", Locale.US);
    fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
    String text =
        "From: "
            + account
            + "\r\nTo: "
            + account
            + "\r\nDate: "
            + fmt.format(new Date(e.getLong("updatedAt")))
            + "\r\nMessage-ID: <"
            + e.getString("eventId")
            + "@huesync.invalid>\r\n"
            + "Subject: HueSync v1\r\n"
            + "X-HueSync: 1\r\n"
            + "MIME-Version: 1.0\r\n"
            + "Content-Type: application/json; charset=utf-8\r\n"
            + "Content-Transfer-Encoding: base64\r\n\r\n"
            + body
            + "\r\n";
    byte[] raw = text.getBytes(StandardCharsets.US_ASCII);
    if (raw.length > MAX_WIRE) throw new IllegalArgumentException("同步记录过大");
    return raw;
  }

  static JSONObject decode(byte[] raw, String account) {
    if (raw.length > MAX_WIRE) return null;
    try {
      String[] split = new String(raw, StandardCharsets.US_ASCII).split("\\r?\\n\\r?\\n", 2);
      if (split.length != 2
          || !Pattern.compile("(?im)^X-HueSync:\\s*1\\s*$").matcher(split[0]).find()
          || !Pattern.compile("(?im)^Content-Transfer-Encoding:\\s*base64\\s*$")
              .matcher(split[0])
              .find()
          || !split[1].matches("[a-zA-Z0-9+/=\\r\\n]+")) return null;
      String json = new String(Base64.getMimeDecoder().decode(split[1]), StandardCharsets.UTF_8);
      JSONObject e = new JSONObject(json);
      return valid(e, account) ? e : null;
    } catch (Exception bad) {
      return null;
    }
  }

  private void save() throws Exception {
    disk.write(state.toString());
  }

  private String put(String kind, String id, JSONObject data) throws Exception {
    String key = kind + ":" + id;
    JSONObject old = records.optJSONObject(key);
    long now = Math.max(System.currentTimeMillis(), old == null ? 0 : old.getLong("updatedAt") + 1);
    JSONObject e =
        new JSONObject()
            .put("v", 1)
            .put("kind", kind)
            .put("id", id)
            .put("updatedAt", now)
            .put("deviceId", state.getString("deviceId"))
            .put("eventId", UUID.randomUUID().toString())
            .put("account", account)
            .put("data", data == null ? JSONObject.NULL : data);
    if (!valid(e, account)) throw new IllegalArgumentException("请检查课题或待办字段");
    records.put(key, e);
    dirty.put(key, true);
    save();
    return id;
  }

  String project(String name) throws Exception {
    String p = Normalizer.normalize(name.trim(), Normalizer.Form.NFC);
    if (p.isEmpty() || p.length()>60 || p.indexOf(0)>=0) throw new IllegalArgumentException("请输入 1 至 60 字的课题名");
    String id = stable(account, "project", p);
    if (!records.has("project:" + id)) put("project", id, new JSONObject().put("project", p));
    return p;
  }

  String todo(
      String name, String title, String note, String deadline, String fallback, String message)
      throws Exception {
    Deadline d = deadline.trim().isEmpty() ? null : new Deadline(deadline, fallback);
    if (message != null && !message.isEmpty() && mid(message) == null)
      throw new IllegalArgumentException("邮件标识无效");
    if (title.trim().isEmpty() || title.trim().length() > 200 || note.length() > 500)
      throw new IllegalArgumentException("请检查标题或备注");
    String p = name.trim().isEmpty() ? "" : project(name);
    JSONObject data =
        new JSONObject()
            .put("project", p)
            .put("title", title.trim())
            .put("note", note)
            .put("done", false)
            .put("createdAt", System.currentTimeMillis())
            .put("messageId", mid(message) == null ? JSONObject.NULL : mid(message))
            .put("dueAt", d == null ? JSONObject.NULL : d.dueAt)
            .put("timeZone", d == null ? JSONObject.NULL : d.timeZone)
            .put("dateOnly", d != null && d.dateOnly)
            .put("deadlineText", deadline.trim());
    return put("todo", UUID.randomUUID().toString(), data);
  }

  String bookmark(String name, String title, String input) throws Exception {
    String doi = input.trim().toLowerCase(Locale.ROOT).replaceFirst("^(?:https://(?:dx\\.)?doi\\.org/|doi:\\s*)", "");
    if (doi.length() > 200 || !doi.matches("10\\.\\d{4,9}/[^\\s\\p{Cntrl}]+"))
      throw new IllegalArgumentException("请输入有效 DOI，例如 10.1234/example");
    if (title.trim().isEmpty() || title.trim().length() > 1000)
      throw new IllegalArgumentException("请输入 1 至 1000 字的论文标题");
    String p = project(name);
    String url = new java.net.URI("https", "doi.org", "/" + doi, null).toASCIIString();
    put("bookmark", stable(account,"bookmark",p,doi), new JSONObject()
        .put("project",p).put("title",title.trim()).put("doi",doi)
        .put("paperId",doi).put("landingUrl",url));
    return p;
  }

  String target(String name, String journalId, String title, String issn) throws Exception {
    String p = project(name);
    put("target",stable(account,"target",p,journalId),new JSONObject()
        .put("project",p).put("journalId",journalId).put("name",title).put("issn",issn));
    return p;
  }

  void removeReference(String kind, String id) throws Exception {
    if (!"bookmark".equals(kind) && !"target".equals(kind))
      throw new IllegalArgumentException("资料类型不正确");
    put(kind,id,null);
  }

  void link(String name, String message, boolean remove) throws Exception {
    String mail = mid(message);
    if (mail == null) throw new IllegalArgumentException("缺少稳定的邮件标识");
    String p = project(name);
    put(
        "link",
        stable(account, "link", p, mail),
        remove ? null : new JSONObject().put("project", p).put("messageId", mail));
  }

  void toggle(String id, boolean done) throws Exception {
    JSONObject data =
        new JSONObject(records.getJSONObject("todo:" + id).getJSONObject("data").toString());
    put("todo", id, data.put("done", done));
  }

  void deleteTodo(String id) throws Exception {
    put("todo", id, null);
  }

  List<JSONObject> list(String kind) throws JSONException {
    List<JSONObject> result = new ArrayList<>();
    Iterator<String> it = records.keys();
    while (it.hasNext()) {
      String key = it.next();
      JSONObject e = records.getJSONObject(key);
      if (key.startsWith(kind + ":") && !e.isNull("data"))
        result.add(
            new JSONObject(e.getJSONObject("data").toString()).put("uuid", e.getString("id")));
    }
    if ("todo".equals(kind))
      result.sort(Comparator.comparing((JSONObject row) -> row.optBoolean("done"))
          .thenComparingLong(row -> row.optLong("dueAt", Long.MAX_VALUE))
          .thenComparing(row -> row.optString("title")));
    else result.sort(Comparator.comparing(row -> row.optString("project")));
    return result;
  }

  int pending() {
    return dirty.length();
  }

  void exchange(SyncTransport transport) throws Exception {
    if (!account.equals(transport.account())) throw new IllegalArgumentException("同步账号不一致");
    for (int i = 0; i < 8; i++) {
      SyncTransport.Page page = transport.pull(state.getString("cursor"));
      for (JSONObject e : page.events) {
        if (!valid(e, account)) continue;
        String key = e.getString("kind") + ":" + e.getString("id");
        if (newer(e, records.optJSONObject(key))) {
          records.put(key, e);
          dirty.remove(key);
        }
      }
      state.put("cursor", page.cursor);
      save();
      if (!page.more) break;
    }
    List<String> keys = new ArrayList<>();
    Iterator<String> it = dirty.keys();
    while (it.hasNext() && keys.size() < 64) keys.add(it.next());
    for (String key : keys) {
      transport.append(records.getJSONObject(key));
      dirty.remove(key);
    }
    // A crash before this checkpoint can duplicate an append, but never loses an edit.
    save();
  }
}
