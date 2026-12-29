package io.localmail.huemail;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Properties;
import javax.mail.Session;
import javax.mail.internet.MimeMessage;

class Loopback {
  static void check(boolean ok) {
    if (!ok) throw new AssertionError();
  }

  public static void main(String[] args) throws Exception {
    check(Mailbox.address(" test ").equals("test@hue.edu.cn"));
    check(Mailbox.address("test@hue.edu.cn.fake").isEmpty());
    check(Mailbox.address("test@stu.hue.edu.cn").length() > 0);
    check(Mailbox.addresses("one@example.org，two@example.org；third@example.org").length == 3);
    try {
      Mailbox.addresses("a@example.org\r\nBcc: other@example.org");
      throw new AssertionError();
    } catch (Mailbox.Notice valid) {
    }
    check(Mailbox.role("归档").equals(Mailbox.ARCH) && Mailbox.role("已发送").equals(Mailbox.SENT));
    Mailbox.Item r = new Mailbox.Item();
    r.email = "author@example.org";
    r.reply = "list@example.org";
    r.messageId = "<parent@example.org>";
    r.to = "me@example.org, list@example.org, team@example.org";
    r.cc = "TEAM@example.org, peer@example.org";
    r.bcc = "hidden@example.org";
    r.subject = "Re: Hello";
    Mailbox.Outgoing reply = Mailbox.reply(r, "me@example.org", true);
    check(
        reply.to.equals("list@example.org")
            && reply.cc.equals("team@example.org, peer@example.org"));
    check(
        reply.bcc.isEmpty()
            && reply.subject.equals(r.subject)
            && reply.replyId.equals(r.messageId));
    check(Mailbox.reply(r, "me@example.org", false).cc.isEmpty());
    System.out.println("Reply-all deduplication, self and Bcc exclusion passed");
    String raw =
        "MIME-Version: 1.0\r\n"
            + "Content-Type: multipart/mixed; boundary=x0\r\n\r\n"
            + "--x0\r\n"
            + "Content-Type: text/plain; charset=utf-8\r\n"
            + "Content-Transfer-Encoding: base64\r\n\r\n"
            + "5L2g5aW9\r\n"
            + "--x0\r\n"
            + "Content-Type: application/octet-stream\r\n"
            + "Content-Disposition: attachment; filename=notes.txt\r\n\r\n"
            + "OK\r\n"
            + "--x0--\r\n";
    Mailbox.Body body =
        Mailbox.parse(
            new MimeMessage(
                Session.getInstance(new Properties()),
                new ByteArrayInputStream(raw.getBytes(StandardCharsets.UTF_8))));
    check(
        body.plain.equals("你好")
            && body.files.size() == 1
            && body.files.get(0).name.equals("notes.txt"));
    System.out.println("Account + MIME attachment + UTF-8 tests passed");
    try (Mailbox box =
        new Mailbox("demo@hue.edu.cn", "local-test-only", "localhost", Integer.parseInt(args[0]))) {
      Mailbox.Page page = box.list(30);
      check(page.items.size() == 1);
      Mailbox.Item m = page.items.get(0);
      System.out.println(m.sender + " " + m.subject + " " + m.uid);
      check(
          m.uid == 17
              && m.unread
              && m.subject.equals("你好")
              && m.email.equals("sample@example.org"));
      check(m.snippet.equals("This is a preview.") && m.unread);
      try (Mailbox other =
          new Mailbox("test2@hue.edu.cn", "test-only", "localhost", Integer.parseInt(args[0]))) {
        Mailbox.Item foreign = other.list(30).items.get(0);
        check(m.uid == foreign.uid && m.validity == foreign.validity);
        Mailbox.BatchResult blocked =
            box.batch(java.util.Arrays.asList(m, foreign), Mailbox.Action.MOVE, Mailbox.ARCH);
        check(blocked.completed == 0 && blocked.failure instanceof Mailbox.Notice);
        try {
          box.flag(foreign, true, true);
          throw new AssertionError();
        } catch (Mailbox.Notice expected) {
        }
      }
      m.validity++;
      try {
        box.open(m);
        throw new AssertionError();
      } catch (Mailbox.Notice expected) {
      }
      m.validity--;
      System.out.println("Cross-account UID collision and stale item blocked");
      Mailbox.Body b = box.openAndRead(m);
      check(b.seen);
      System.out.println("Preview PEEK + open and mark read passed");
      check(b.plain.equals("Hello from test."));
      check(b.files.size() == 1 && b.files.get(0).name.equals("demo.txt"));
      ByteArrayOutputStream downloaded = new ByteArrayOutputStream();
      box.save(m, b.files.get(0), downloaded);
      check(downloaded.toString("UTF-8").equals("local!!!"));
      System.out.println("IMAP multipart and on-demand file download passed");
      Mailbox.BatchResult result =
          box.batch(java.util.Arrays.asList(m, m), Mailbox.Action.UNREAD, null);
      check(result.completed == 1 && result.skipped == 1 && result.failure == null);
      check(box.search(Mailbox.IN, "sample", 30).items.size() == 1);
      System.out.println("Batch deduplication, manual unread and header search passed");
      box.flag(m, true, true);
      box.flag(m, false, true);
      Mailbox.Outgoing o = new Mailbox.Outgoing();
      o.to = "first@example.org";
      o.cc = "second@example.org";
      o.bcc = "hidden@example.org";
      o.subject = "测试发信";
      o.body = "Hello, 测试";
      o.names.add("笔记.txt");
      o.parts.add("trial".getBytes(StandardCharsets.UTF_8));
      box.submit(o, "localhost", Integer.parseInt(args[1]));
      System.out.println("SMTP submission with CC, BCC and attachment passed");
      box.draft(o);
      check(box.moreFolders().contains("custom:Team"));
      Mailbox.Item locked = box.list("custom:Team", 30).items.get(0);
      Mailbox.Body partial = box.openAndRead(locked);
      check(!partial.seen && partial.plain.equals("Hello from test."));
      try {
        box.save(locked, b.files.get(0), new ByteArrayOutputStream());
        throw new AssertionError();
      } catch (Mailbox.Notice expected) {
      }
      Mailbox.BatchResult stopped =
          box.batch(java.util.Arrays.asList(m, locked, m), Mailbox.Action.STAR, null);
      check(
          stopped.requested == 3
              && stopped.completed == 1
              && stopped.skipped == 0
              && stopped.failure != null);
      System.out.println(
          "Failed auto-read keeps body; attachment scope and partial batch result passed");
      check(box.list(Mailbox.STAR, 30).items.size() == 1);
      if (args[2].equals("IMAP4rev1")) {
        try {
          box.move(m, Mailbox.ARCH);
          throw new AssertionError("Unprotected move");
        } catch (Mailbox.Notice safe) {
          check(safe.getMessage().contains("保留"));
        }
        check(box.list(30).count == 1 && box.list(Mailbox.ARCH, 30).count == 0);
        System.out.println("Unsafe move refused");
      } else {
        box.move(m, Mailbox.ARCH);
        check(box.list(30).count == 0);
        Mailbox.Page archive = box.list(Mailbox.ARCH, 30);
        check(archive.count == 1);
        box.move(archive.items.get(0), Mailbox.IN);
        check(box.list(30).count == 1);
        check(box.list(Mailbox.ARCH, 30).count == 0);
        System.out.println("Draft, STAR, archive and restore passed");
      }
      System.out.println("IMAPS connect + envelope + UID + peek body + flags passed");
    }
    // The loopback certificate is valid only for DNS name localhost.
    // An otherwise trusted certificate with the wrong name must fail before IMAP login.
    try (Mailbox mismatch =
        new Mailbox("fixture@hue.edu.cn", "test-only", "127.0.0.1", Integer.parseInt(args[0]))) {
      try {
        mismatch.list(1);
        throw new AssertionError("Unexpected TLS success");
      } catch (javax.mail.MessagingException expected) {
        check(
            expected.toString().toLowerCase().contains("identity")
                || expected.toString().toLowerCase().contains("subject alternative"));
        System.out.println("Wrong TLS identity refused");
      }
      try {
        Mailbox.Outgoing test = new Mailbox.Outgoing();
        test.to = "a@example.org";
        test.body = "test";
        mismatch.submit(test, "127.0.0.1", Integer.parseInt(args[1]));
        throw new AssertionError("Unexpected SMTP TLS success");
      } catch (javax.mail.MessagingException expected) {
        check(
            expected.toString().toLowerCase().contains("identity")
                || expected.toString().toLowerCase().contains("subject alternative"));
        System.out.println("Wrong SMTP TLS identity refused");
      }
    }
  }
}
