package io.localmail.huemail;

import com.sun.mail.imap.IMAPSSLStore;
import java.nio.file.*;
import java.time.Instant;
import java.util.Properties;
import javax.mail.*;
import org.json.JSONObject;

/** Exercises the Android JavaMail transport on a local TLS server. */
final class HueSyncInterop {
  static void check(boolean pass) {
    if (!pass) throw new AssertionError();
  }

  public static void main(String[] args) throws Exception {
    String who = "student@hue.edu.cn";
    HueSync.Storage local = new HueSync.Storage() {
      String data;
      public String read() { return data; }
      public void write(String s) { data = s; }
    };
    HueSync offline = new HueSync(who,local);
    String later = offline.todo("课题","稍后","备注","",null,null);
    String soon = offline.todo("课题","返修","","2027-04-12",null,null);
    check(offline.pending()==3 && offline.list("todo").get(0).getString("uuid").equals(soon));
    offline.toggle(soon,true);
    offline = new HueSync(who,local);
    check(offline.list("todo").get(0).getString("uuid").equals(later));
    offline.deleteTodo(later);
    offline = new HueSync(who,local);
    check(offline.list("todo").size()==1 && offline.pending()==3);
    offline.bookmark("课题","示例","10.1234/Test");
    offline.bookmark("课题","新版标题","https://doi.org/10.1234/test");
    check(offline.list("bookmark").size()==1);
    offline.removeReference("bookmark",offline.list("bookmark").get(0).getString("uuid"));
    check(offline.list("bookmark").isEmpty());
    try {
      offline.bookmark("课题","无效","http://example.com");
      throw new AssertionError("bad DOI");
    } catch (IllegalArgumentException expected) {}
    try {
      new HueSync("other@hue.edu.cn",local);
      throw new AssertionError("cross-account read");
    } catch (IllegalStateException expected) {}
    int port = Integer.parseInt(args[1]);
    Properties config = new Properties();
    config.setProperty("mail.imaps.ssl.checkserveridentity", "true");
    config.setProperty("mail.imaps.timeout", "8000");
    config.setProperty("mail.imaps.fetchsize", "131072");
    Path state = Paths.get(args[2]);
    HueSync sync =
        new HueSync(
            who,
            new HueSync.Storage() {
              public String read() throws Exception {
                return Files.exists(state) ? Files.readString(state) : null;
              }

              public void write(String s) throws Exception {
                Files.writeString(state, s);
              }
            });
    try (IMAPSSLStore server =
        new IMAPSSLStore(
            Session.getInstance(config),
            new URLName("imaps", "localhost", port, null, null, null))) {
      server.connect("localhost", port, who, "test-only");
      ImapSyncTransport transport = new ImapSyncTransport(who, server);
      sync.exchange(transport);
      check(sync.list("todo").size() == 1);
      JSONObject t = sync.list("todo").get(0);
      check(t.getString("title").equals("返修"));
      check(t.getString("messageId").equals("<Paper@example.org>"));
      check(t.getLong("dueAt") == Instant.parse("2027-05-01T21:00:00Z").toEpochMilli());
      check(sync.list("bookmark").stream().anyMatch(b -> "W2".equals(b.optString("paperId"))));
      check(sync.list("target").stream().anyMatch(t1 -> "ieee-tii".equals(t1.optString("journalId"))));
      check(
          sync.list("project")
              .get(0)
              .getString("uuid")
              .equals(HueSync.stable(who, "project", "储能")));
      if (args[0].equals("edit")) {
        check(!t.getBoolean("done"));
        sync.toggle(t.getString("uuid"), true);
        sync.todo("储能", "整理数据", "", "2027-05-01 AoE", null, "<Follow@EXAMPLE.ORG>");
        sync.link("储能", "<Follow@EXAMPLE.ORG>", false);
        sync.bookmark("储能","手机收藏","https://doi.org/10.1234/PV");
        sync.target("储能","els-jes","Journal of Energy Storage","2352-152X");
        check(sync.pending()==5);
        sync.exchange(transport);
        check(sync.pending()==0);
      } else {
        check(t.getBoolean("done"));
        check(sync.list("link").size() == 1);
      }
    }
  }
}
