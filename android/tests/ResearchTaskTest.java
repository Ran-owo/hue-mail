package io.localmail.huemail;

import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/** In-memory Android research workflow. No Android framework, credentials or server. */
final class ResearchTaskTest {
  private static final String USER = "test@hue.edu.cn";
  private static final String NOTE = "返修进度：1/2\n☑ 核对图号\n☐ 补充方法";

  private static final class Memory implements HueSync.Storage {
    String data;
    public String read() { return data; }
    public void write(String value) { data = value; }
  }

  private static final class Server implements SyncTransport {
    final List<JSONObject> uploads = new ArrayList<>();
    boolean more;
    int pulls;
    public String account() { return USER; }
    public Page pull(String cursor) { return new Page("1:" + ++pulls, more); }
    public void append(JSONObject e) { uploads.add(e); }
  }

  private static void check(boolean value, String name) {
    if (!value) throw new AssertionError(name);
  }

  private interface Attempt { void run() throws Exception; }
  private static void rejected(Attempt action) throws Exception {
    try { action.run(); } catch (IllegalArgumentException expected) { return; }
    throw new AssertionError("Expected rejection");
  }

  public static void main(String[] args) throws Exception {
    Memory memory = new Memory();
    HueSync s = new HueSync(USER, memory);
    String id = s.todo("甲", "返修 · 图表", NOTE, "2027-05-01 AoE", null, null);
    s.todo("乙", "未定时间", "", "", null, null);
    JSONObject item = s.list("todo").get(0);
    String deadline = ResearchTask.details(item, ZoneId.of("Asia/Shanghai"));
    check(deadline.contains("2027-05-01 23:59:59  AoE · UTC-12:00（仅日期）"), "date-only AoE");
    check(deadline.contains("手机时间：2027-05-02 19:59:59  北京时间"), "local day rollover");
    check(deadline.contains("截止原文：2027-05-01 AoE"), "original deadline");
    check(ResearchTask.late(item, item.getLong("dueAt") + 1), "late");
    s.toggle(id, true);
    JSONObject done = new HueSync(USER, memory).list("todo").get(1);
    check(!ResearchTask.late(done, Long.MAX_VALUE) && NOTE.equals(done.getString("note")), "done keeps requirements");
    JSONObject missing = s.list("todo").get(0);
    check(ResearchTask.deadline(missing).equals("未设截止时间"), "no deadline");
    missing.put("deadlineText", "下周");
    check(ResearchTask.deadline(missing).equals("时间待确认：下周"), "unresolved date");
    Deadline ny = new Deadline("2027-05-01 17:00 America/New_York", null);
    check(Deadline.display(ny.dueAt, ny.timeZone).endsWith("America/New_York · UTC-04:00"), "DST");
    rejected(() -> new Deadline("2027-11-07 01:30 America/New_York", null));

    s.requireProject("甲", id);
    rejected(() -> s.requireProject("乙", id));
    rejected(() -> s.requireProject("投稿资料", null));
    s.bookmark("甲", "初稿", "10.1234/ABC");
    s.bookmark("甲", "修订稿", "https://doi.org/10.1234/abc");
    s.bookmark("乙", "同文不同课题", "doi:10.1234/abc");
    check(s.list("bookmark").size() == 2, "deduplicate within project only");
    s.deleteTodo(id);
    rejected(() -> s.requireProject("甲", id));

    for (String link : new String[]{"http://example.org", "https://user@example.org", "https://bad link",
        "https://example.org:70000", "https://example.org/\u202eabc"})
      rejected(() -> s.capture("甲", null, null, link));
    rejected(() -> s.capture("甲", "../data.txt", new byte[]{1}, null));
    check(s.pendingCaptures() == 0, "nothing queued after invalid input");
    s.capture("甲", "图1.csv", new byte[]{1, 2, 3}, null);
    s.capture("甲", null, null, "https://example.org/revision");
    Server server = new Server();
    try {
      s.exchange(server, () -> server.pulls == 0);
      throw new AssertionError("Expected opt-out to stop upload");
    } catch (IllegalStateException expected) {}
    HueSync retry = new HueSync(USER, memory);
    check(server.uploads.isEmpty() && retry.pendingCaptures() == 2, "opt-out preserves queue");
    check(retry.exchange(server) && retry.pending() == 0 && retry.pendingCaptures() == 0, "retry");
    int transfers = 0;
    for (JSONObject e : server.uploads) if ("capture".equals(e.getString("kind"))) {
      check(e.getInt("v") == 1 && "甲".equals(e.getJSONObject("data").getString("project")), "same project / v1");
      transfers++;
    }
    check(transfers == 2, "one link, one file");
    server.more = true;
    check(!retry.exchange(server), "incomplete pull not reported as complete");
    server.more = false;
    for (int i = 0; i < 65; i++) retry.project("课题" + i);
    check(!retry.exchange(server) && retry.pending() == 1, "bounded upload not complete");
    check(retry.exchange(server) && retry.pending() == 0, "remaining upload");
    System.out.println("Research deadlines, project binding, bookmarks, captures and queue status passed");
  }
}
