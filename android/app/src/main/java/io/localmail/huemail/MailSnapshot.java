package io.localmail.huemail;

import java.io.*;
import java.util.*;

/** Bounded offline representation. It contains no live message handles and no attachment bytes. */
final class MailSnapshot {
  final Mailbox.Page inbox = new Mailbox.Page();
  final LinkedHashSet<String> pins = new LinkedHashSet<>();
  final LinkedHashMap<String, String> texts = new LinkedHashMap<>();

  void remember(Mailbox.Item item, String body) {
    if (!Mailbox.IN.equals(item.folder) || body == null || body.length() == 0) return;
    String key = MailRules.id(item);
    texts.remove(key);
    texts.put(key, limit(body, 19000));
    while (texts.size() > 30) texts.remove(texts.keySet().iterator().next());
  }

  void replace(Mailbox.Page page) {
    if (inbox != page) {
      inbox.items.clear();
      inbox.generation = page.generation;
      for (Mailbox.Item m : page.items)
        if (Mailbox.IN.equals(m.folder) && inbox.items.size() < 100) inbox.items.add(m);
      inbox.count = inbox.items.size();
    }
    HashSet<String> live = new HashSet<>();
    for (Mailbox.Item m : inbox.items) live.add(MailRules.id(m));
    texts.keySet().retainAll(live);
  }

  void toggle(Mailbox.Item m) {
    String k = MailRules.id(m);
    if (!pins.remove(k)) pins.add(k);
    while (pins.size() > 200) pins.remove(pins.iterator().next());
  }

  boolean pinned(Mailbox.Item m) {
    return pins.contains(MailRules.id(m));
  }

  static String limit(String v, int len) {
    return v.length() <= len ? v : v.substring(0, len - 1) + "…";
  }

  void encode(DataOutputStream out) throws IOException {
    out.writeInt(2);
    out.writeLong(inbox.generation);
    out.writeInt(inbox.items.size());
    for (Mailbox.Item m : inbox.items) {
      out.writeLong(m.validity);
      out.writeLong(m.uid);
      out.writeLong(m.when);
      out.writeBoolean(m.unread);
      out.writeBoolean(m.starred);
      for (String s : new String[] {m.sender, m.email, m.subject, m.snippet, m.to, m.cc})
        out.writeUTF(limit(s, 600));
      out.writeUTF(m.messageId.length() <= 998 ? m.messageId : "");
      out.writeUTF(texts.getOrDefault(MailRules.id(m), ""));
    }
    out.writeInt(pins.size());
    for (String pin : pins) out.writeUTF(limit(pin, 1000));
  }

  static MailSnapshot decode(DataInputStream in) throws IOException {
    int version = in.readInt();
    if (version != 1 && version != 2) throw new IOException();
    MailSnapshot saved = new MailSnapshot();
    saved.inbox.generation = in.readLong();
    int count = in.readInt();
    if (count < 0 || count > 100) throw new IOException();
    for (int i = 0; i < count; i++) {
      Mailbox.Item m = new Mailbox.Item();
      m.validity = in.readLong();
      m.uid = in.readLong();
      m.when = in.readLong();
      m.unread = in.readBoolean();
      m.starred = in.readBoolean();
      m.sender = in.readUTF();
      m.email = in.readUTF();
      m.subject = in.readUTF();
      m.snippet = in.readUTF();
      m.to = in.readUTF();
      m.cc = in.readUTF();
      if (version >= 2) m.messageId = in.readUTF();
      saved.inbox.items.add(m);
      saved.remember(m, in.readUTF());
    }
    saved.inbox.count = count;
    int n = in.readInt();
    if (n < 0 || n > 200) throw new IOException();
    for (int j = 0; j < n; j++) saved.pins.add(in.readUTF());
    return saved;
  }
}
