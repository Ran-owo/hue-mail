package io.localmail.huemail;

import com.sun.mail.imap.*;
import java.io.*;
import java.util.*;
import javax.mail.*;
import javax.mail.internet.MimeMessage;
import org.json.JSONObject;

final class ImapSyncTransport implements SyncTransport {
  private final String user;
  private final IMAPStore store;
  private IMAPFolder selected;

  ImapSyncTransport(Mailbox box) throws Exception {
    this(box.syncAccount(), box.syncStore());
  }

  // Allows the same transport to run against an isolated TLS fixture.
  ImapSyncTransport(String user, IMAPStore store) {
    if (!Mailbox.school(user)) throw new IllegalArgumentException("非校园账号");
    this.user = user.toLowerCase(Locale.ROOT);
    this.store = store;
  }

  public String account() {
    return user;
  }

  private IMAPFolder folder() throws Exception {
    if (selected != null) return selected;
    Folder parent = store.getDefaultFolder(), candidate = null;
    for (Folder f : parent.list("*")) {
      if (f.getName().equals("其他文件夹")) parent = f;
      if (!f.getName().trim().equalsIgnoreCase(Mailbox.SYNC)) continue;
      if (Mailbox.SYNC.equals(f.getFullName())) return selected = (IMAPFolder) f;
      if (candidate == null || f.getFullName().compareTo(candidate.getFullName()) < 0)
        candidate = f;
    }
    if (candidate == null) {
      candidate = parent.getFolder(Mailbox.SYNC);
      if (!candidate.exists() && !candidate.create(Folder.HOLDS_MESSAGES) && !candidate.exists())
        throw new MessagingException("无法创建科研同步目录");
    }
    return selected = (IMAPFolder) candidate;
  }

  public void append(JSONObject event) throws Exception {
    byte[] raw = HueSync.encode(event, user);
    MimeMessage m =
        new MimeMessage(Session.getInstance(new Properties()), new ByteArrayInputStream(raw));
    m.setFlag(Flags.Flag.SEEN, true);
    folder().appendMessages(new Message[] {m});
  }

  public Page pull(String cursor) throws Exception {
    IMAPFolder f = folder();
    f.open(Folder.READ_ONLY);
    try {
      long generation = f.getUIDValidity(), end = f.getUIDNext() - 1;
      if (generation <= 0 || end < 0) throw new MessagingException("无法读取科研同步目录状态");
      String prefix = generation + ":";
      long last =
          cursor.startsWith(prefix) ? Long.parseLong(cursor.substring(prefix.length())) : 0L;
      long high = Math.min(end, last + 64);
      Page page = new Page(prefix + high, high < end);
      if (high <= last || f.getMessageCount() == 0) return page;
      Message[] batch = f.getMessagesByUID(last + 1, high);
      FetchProfile fetch = new FetchProfile();
      fetch.add(FetchProfile.Item.SIZE);
      fetch.add(UIDFolder.FetchProfileItem.UID);
      if (batch.length > 0) f.fetch(batch, fetch);
      for (Message row : batch) {
        if (row == null || row.isExpunged()) continue;
        IMAPMessage m = (IMAPMessage) row;
        long uid = f.getUID(m);
        if (uid <= last || uid > high || m.getSize() > HueSync.MAX_WIRE) continue;
        m.setPeek(true);
        try (InputStream in = m.getMimeStream()) {
          ByteArrayOutputStream out = new ByteArrayOutputStream();
          byte[] buf = new byte[4096];
          for (int n; (n = in.read(buf)) != -1 && out.size() <= HueSync.MAX_WIRE; )
            out.write(buf, 0, n);
          JSONObject e = HueSync.decode(out.toByteArray(), user);
          if (e != null) page.events.add(e);
        }
      }
      return page;
    } finally {
      f.close(false);
    }
  }
}
