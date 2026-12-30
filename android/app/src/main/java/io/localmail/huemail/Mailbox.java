package io.localmail.huemail;

import com.sun.mail.imap.*;
import java.io.*;
import java.nio.charset.*;
import java.util.*;
import javax.mail.*;
import javax.mail.internet.*;
import javax.mail.search.*;

/** Used only by one background executor. No logs, server discovery or cleartext fallback. */
final class Mailbox implements AutoCloseable {
  static final String HOST = "imap.exmail.qq.com";
  static final int PORT = 993;
  static final int PAGE = 30;
  static final int LIMIT = 50 * 1024 * 1024;
  private final String login, password;
  private IMAPStore store;
  private IMAPFolder folder;
  private final String host;
  private final int port;

  Mailbox(String login, String password) {
    this(login, password, HOST, PORT);
  }

  // Used by the loopback integration tests. The UI never accepts a host or port.
  Mailbox(String login, String password, String host, int port) {
    this.login = login;
    this.password = password;
    this.host = host;
    this.port = port;
  }

  static String address(String input) {
    String s = input.trim();
    if (!s.contains("@")) s += "@hue.edu.cn";
    if (!s.matches("(?i)[a-z0-9._%+\\-]{1,80}@([a-z0-9\\-]+\\.)*hue\\.edu\\.cn")) return "";
    return s;
  }

  static final String IN = "INBOX",
      ARCH = "Archive",
      SENT = "Sent",
      DRAFT = "Drafts",
      TRASH = "Trash",
      JUNK = "Junk",
      STAR = ":star";
  static final String[] STANDARD = {IN, ARCH, SENT, DRAFT, TRASH, JUNK};
  static final String SMTP = "smtp.exmail.qq.com";
  static final int SUBMISSION = 465;
  private Map<String, String> routes;
  private String selected;
  private final Map<String, String> extras = new LinkedHashMap<>();

  static String title(String key) {
    switch (key) {
      case IN:
        return "收件箱";
      case ARCH:
        return "归档";
      case SENT:
        return "已发送";
      case DRAFT:
        return "草稿箱";
      case TRASH:
        return "已删除";
      case JUNK:
        return "垃圾邮件";
      case STAR:
        return "星标邮件";
      default:
        return key.startsWith("custom:") ? key.substring(7) : key;
    }
  }

  static String role(String value) {
    switch (value.toLowerCase(Locale.ROOT).replace("\\", "").trim()) {
      case "inbox":
      case "收件箱":
        return IN;
      case "archive":
      case "archives":
      case "归档":
      case "归档邮件":
      case "已归档":
        return ARCH;
      case "sent":
      case "sent messages":
      case "sent items":
      case "已发送":
      case "已发送邮件":
      case "发件箱":
        return SENT;
      case "draft":
      case "drafts":
      case "草稿":
      case "草稿箱":
        return DRAFT;
      case "trash":
      case "deleted messages":
      case "deleted items":
      case "已删除":
      case "废纸篓":
        return TRASH;
      case "junk":
      case "junk e-mail":
      case "spam":
      case "垃圾箱":
      case "垃圾邮件":
        return JUNK;
      default:
        return null;
    }
  }

  String syncAccount() {
    if (!school(login) || !HOST.equals(host) || port != PORT)
      throw new IllegalStateException("科研同步仅支持官方校园邮箱");
    return login.toLowerCase(Locale.ROOT);
  }
  IMAPStore syncStore() throws Exception {
    syncAccount();
    session();
    return store;
  }

  private void session() throws Exception {
    if (store != null && store.isConnected()) return;
    close();
    Properties p = new Properties();
    p.setProperty("mail.imaps.ssl.enable", "true");
    p.setProperty("mail.imaps.ssl.checkserveridentity", "true");
    p.setProperty("mail.imaps.ssl.socketFactory.fallback", "false");
    p.setProperty("mail.imaps.connectiontimeout", "12000");
    p.setProperty("mail.imaps.timeout", "20000");
    p.setProperty("mail.imaps.writetimeout", "16000");
    p.setProperty("mail.imaps.fetchsize", "131072");
    p.setProperty("mail.imaps.peek", "true");
    p.setProperty("mail.imaps.throwsearchexception", "true");
    p.setProperty("mail.imaps.auth.mechanisms", "PLAIN LOGIN");
    p.setProperty("mail.imaps.allowreadonlyselect", "true");
    p.setProperty("mail.imaps.auth.ntlm.disable", "true");
    p.setProperty("mail.imaps.sasl.enable", "false");
    Session session = Session.getInstance(p);
    store = new IMAPSSLStore(session, new URLName("imaps", host, port, null, null, null));
    store.connect(host, port, login, password);
  }

  static final String SYNC = "HueMail-Sync";
  static final String DEFAULT_ARCHIVE = "归档";
  static boolean school(String user) {
    return user.matches("(?i)[a-z0-9._%+\\-]{1,80}@hue\\.edu\\.cn");
  }

  static int archiveRank(String name, boolean special) {
    if (special) return 0;
    int n = Arrays.asList("archive","归档","archives","已归档","归档邮件")
        .indexOf(name.trim().toLowerCase(Locale.ROOT));
    return n < 0 ? Integer.MAX_VALUE : n + 1;
  }

  private Folder parent;
  private void discover() throws Exception {
    session();
    if (routes != null) return;
    Map<String, String> map = new HashMap<>();
    map.put(IN, IN);
    extras.clear();
    Folder[] entries = store.getDefaultFolder().list("*");
    int best = Integer.MAX_VALUE;
    parent = null;
    for (Folder f : entries) {
      if ("其他文件夹".equals(f.getName())) parent = f;
      if (school(login) && SYNC.equalsIgnoreCase(f.getName().trim())) continue;
      boolean explicit = false;
      if ((f.getType() & Folder.HOLDS_MESSAGES) == 0) continue;
      String k = role(f.getName());
      if (f instanceof IMAPFolder) {
        String[] attrs = ((IMAPFolder) f).getAttributes();
        if (attrs != null)
          for (String flag : attrs) {
            String special = role(flag);
            if (special != null) {
              k = special;
              explicit = ARCH.equals(special);
              if (explicit) break;
            }
          }
      }
      if (ARCH.equals(k)) {
        int rank = archiveRank(f.getName(), explicit);
        String previous = map.get(ARCH);
        if (previous == null || rank < best || (rank == best && f.getFullName().compareTo(previous) < 0)) {
          if (previous != null) extras.put("custom:" + previous, previous);
          best = rank;
          map.put(ARCH, f.getFullName());
        } else extras.put("custom:" + f.getFullName(), f.getFullName());
        continue;
      }
      if (k != null && (!map.containsKey(k) || IN.equals(k))) map.put(k, f.getFullName());
      else extras.put("custom:" + f.getFullName(), f.getFullName());
    }
    map.putAll(extras);
    routes = map;
  }

  List<String> moreFolders() throws Exception {
    routes = null;
    discover();
    return new ArrayList<>(extras.keySet());
  }

  static class Notice extends Exception {
    Notice(String reason) {
      super(reason);
    }
  }

  private IMAPFolder resolve(String key, boolean create) throws Exception {
    session();
    if (IN.equals(key)) return (IMAPFolder) store.getFolder(IN);
    discover();
    String name = routes.get(key);
    if (name == null && !key.equals(ARCH) && !key.equals(DRAFT))
      throw new Notice("服务器没有提供“" + title(key) + "”文件夹。");
    if (name == null && ARCH.equals(key) && create) {
      routes = null;
      discover();
      name = routes.get(key);
    }
    String fallback = ARCH.equals(key) ? DEFAULT_ARCHIVE : key;
    IMAPFolder dest = (IMAPFolder) (name == null && ARCH.equals(key) && parent != null
        ? parent.getFolder(fallback) : store.getFolder(name == null ? fallback : name));
    if (name == null) {
      if (!dest.exists()) {
        if (!create) return null;
        if (!dest.create(Folder.HOLDS_MESSAGES) && !dest.exists())
          throw new Notice("没有创建“" + title(key) + "”文件夹的权限。");
      }
      routes.put(key, dest.getFullName());
    }
    return dest;
  }

  private IMAPFolder connected(String key) throws Exception {
    if (key.equals(selected) && folder != null && folder.isOpen()) return folder;
    if (folder != null && folder.isOpen()) folder.close(false);
    selected = null;
    folder = resolve(key, false);
    if (folder == null) return null;
    try {
      folder.open(Folder.READ_WRITE);
    } catch (ReadOnlyFolderException e) {
      folder.open(Folder.READ_ONLY);
    }
    selected = key;
    return folder;
  }

  static final class Item {
    private Object owner;
    private String sourceFolder;
    private long sourceUid, sourceValidity;
    long uid, validity, when;
    String sender = "", email = "", subject = "", sample;
    String snippet = "", folder = IN, reply = "", to = "", cc = "", bcc = "", messageId = "";
    boolean unread, starred;
  }

  static final class Page {
    long generation;
    int count;
    final ArrayList<Item> items = new ArrayList<>();
  }

  static final class FilePart {
    private Item origin;
    final String name;
    final int size;
    final int[] indexes;

    FilePart(String name, int size, int[] path) {
      this.name = name;
      this.size = size;
      this.indexes = path;
    }
  }

  static final class Body {
    String plain = "", html = "";
    int remaining = 1024 * 1024, parts = 150;
    boolean truncated, seen;
    final ArrayList<FilePart> files = new ArrayList<>();
  }

  static String clean(String val) {
    if (val == null) return "";
    return val.replaceAll("[\\p{Cntrl}\\u202A-\\u202E\\u2066-\\u2069]", " ").trim();
  }

  static String decoded(String text) {
    if (text == null) return "";
    try {
      return clean(MimeUtility.decodeText(text));
    } catch (Exception e) {
      return clean(text);
    }
  }

  private boolean headersOnly;

  Page notificationPage() throws Exception {
    headersOnly = true;
    try {
      return list(IN, 50);
    } finally {
      headersOnly = false;
    }
  }

  Page list(int limit) throws Exception {
    return list(IN, limit);
  }

  Page list(String key, int limit) throws Exception {
    return search(key, "", limit);
  }

  Page search(String key, String query, int limit) throws Exception {
    if (limit <= 0) throw new Notice("请指定有效的加载数量。");
    String q = clean(query);
    if (q.length() > 240) throw new Notice("搜索词过长，请缩短后重试。");
    if (STAR.equals(key)) {
      Page stars = load(IN, limit, true, q);
      Page archive = load(ARCH, limit, true, q);
      stars.count += archive.count;
      stars.items.addAll(archive.items);
      stars.items.sort((a, b) -> Long.compare(b.when, a.when));
      if (stars.items.size() > limit) stars.items.subList(limit, stars.items.size()).clear();
      return stars;
    }
    return load(key, limit, false, q);
  }

  private Page load(String key, int limit, boolean onlyStars, String q) throws Exception {
    IMAPFolder f = connected(key);
    Page out = new Page();
    if (f == null) return out;
    out.generation = f.getUIDValidity();
    int n = out.count = f.getMessageCount();
    if (n == 0) return out;
    long validity = out.generation;
    Message[] ms;
    if (onlyStars || !q.isEmpty()) {
      SearchTerm term = onlyStars ? new FlagTerm(new Flags(Flags.Flag.FLAGGED), true) : null;
      if (!q.isEmpty()) {
        SearchTerm text =
            new OrTerm(
                new SearchTerm[] {
                  new SubjectTerm(q),
                  new FromStringTerm(q),
                  new RecipientStringTerm(Message.RecipientType.TO, q),
                  new RecipientStringTerm(Message.RecipientType.CC, q)
                });
        term = term == null ? text : new AndTerm(term, text);
      }
      Message[] flagged = f.search(term);
      out.count = flagged.length;
      if (flagged.length == 0) return out;
      ms = Arrays.copyOfRange(flagged, Math.max(0, flagged.length - limit), flagged.length);
    } else ms = f.getMessages(Math.max(1, n - limit + 1), n);
    FetchProfile fp = new FetchProfile();
    fp.add(FetchProfile.Item.ENVELOPE);
    fp.add(FetchProfile.Item.FLAGS);
    fp.add(UIDFolder.FetchProfileItem.UID);
    f.fetch(ms, fp);
    for (int i = ms.length - 1; i >= 0; i--) {
      Message m = ms[i];
      if (m.isExpunged()) continue;
      Item a = new Item();
      a.folder = key;
      try {
        a.validity = validity;
        a.uid = f.getUID(m);
        if (a.uid < 1) continue;
        a.unread = !m.isSet(Flags.Flag.SEEN);
        a.starred = m.isSet(Flags.Flag.FLAGGED);
        Date d = m.getSentDate();
        a.when = d == null ? 0 : d.getTime();
        try {
          a.subject = clean(m.getSubject());
        } catch (Exception ignored) {
        }
        if (a.subject.isEmpty()) a.subject = "（无主题）";
        try {
          Address[] from = m.getFrom();
          if (from != null && from.length > 0 && from[0] instanceof InternetAddress) {
            InternetAddress ia = (InternetAddress) from[0];
            a.email = clean(ia.getAddress());
            a.sender = clean(ia.getPersonal());
          }
        } catch (Exception ignored) {
        }
        try {
          a.to = emails(m.getRecipients(Message.RecipientType.TO));
          a.cc = emails(m.getRecipients(Message.RecipientType.CC));
          if (DRAFT.equals(key)) a.bcc = emails(m.getRecipients(Message.RecipientType.BCC));
          a.reply = emails(m.getReplyTo());
          a.messageId = clean(((IMAPMessage) m).getMessageID());
        } catch (Exception ignored) {
        }
        if (a.reply.isEmpty()) a.reply = a.email;
        if (a.sender.isEmpty()) a.sender = a.email.isEmpty() ? "未知发件人" : a.email;
        a.owner = mailboxId;
        a.sourceFolder = key;
        a.sourceUid = a.uid;
        a.sourceValidity = a.validity;
        out.items.add(a);
      } catch (MessageRemovedException ignored) {
      }
    }
    if (!headersOnly) previews(f, out.items);
    return out;
  }

  // One bounded, non-marking fetch for a page. A server may omit this optional data.
  private void previews(IMAPFolder f, List<Item> items) {
    if (items.isEmpty()) return;
    final Map<Long, Item> ids = new HashMap<>();
    final StringJoiner uids = new StringJoiner(",");
    for (Item item : items)
      if (item.uid > 0 && ids.size() < 180) {
        ids.put(item.uid, item);
        uids.add(Long.toString(item.uid));
      }
    if (ids.isEmpty()) return;
    try {
      Session session = Session.getInstance(new Properties());
      f.doCommand(
          p -> {
            com.sun.mail.iap.Response[] rows =
                p.command("UID FETCH " + uids + " (UID BODY.PEEK[]<0.6144>)", null);
            if (rows == null || rows.length == 0) return null;
            for (com.sun.mail.iap.Response row : rows) {
              if (!(row instanceof com.sun.mail.imap.protocol.FetchResponse)) continue;
              com.sun.mail.imap.protocol.FetchResponse response =
                  (com.sun.mail.imap.protocol.FetchResponse) row;
              com.sun.mail.imap.protocol.UID uid =
                  response.getItem(com.sun.mail.imap.protocol.UID.class);
              com.sun.mail.imap.protocol.BODY part =
                  response.getItem(com.sun.mail.imap.protocol.BODY.class);
              if (uid == null || part == null || !ids.containsKey(uid.uid)) continue;
              try {
                ByteArrayInputStream bytes = part.getByteArrayInputStream();
                if (bytes == null || bytes.available() > 6144) continue;
                Body parsed = parse(new MimeMessage(session, bytes));
                String preview =
                    parsed.plain.isEmpty()
                        ? parsed
                            .html
                            .replaceAll("(?is)<(style|script|head)\\b[^>]*>.*?</\\1\\s*>", " ")
                            .replaceAll("<[^>]{0,512}>", " ")
                            .replace("&nbsp;", " ")
                            .replace("&amp;", "&")
                        : parsed.plain;
                ids.get(uid.uid).snippet = snippet(preview);
              } catch (Exception ignored) {
              }
            }
            p.notifyResponseHandlers(rows);
            p.handleResult(rows[rows.length - 1]);
            return null;
          });
    } catch (Exception ignored) {
    }
  }

  static String snippet(String source) {
    if (source == null) return "";
    String value =
        clean(source.substring(0, Math.min(source.length(), 800))).replaceAll("\\s+", " ").trim();
    return value.length() > 180 ? value.substring(0, 180) : value;
  }

  Body openAndRead(Item item) throws Exception {
    Body b = open(item);
    if (!item.unread) b.seen = true;
    else
      try {
        flag(item, false, true);
        b.seen = true;
      } catch (Exception ignored) {
      }
    return b;
  }

  int badge(String key) throws Exception {
    IMAPFolder f = resolve(key, false);
    if (f == null) return 0;
    return ARCH.equals(key) || DRAFT.equals(key) ? f.getMessageCount() : f.getUnreadMessageCount();
  }

  // Preserve the identity of a server message even if two accounts use the same numerical UID.
  private final Object mailboxId = new Object();

  private void checkBinding(Item a) throws Notice {
    if (a == null
        || a.owner != mailboxId
        || a.uid < 1
        || a.uid != a.sourceUid
        || a.validity != a.sourceValidity
        || !a.sourceFolder.equals(a.folder)) throw new Notice("这封邮件不属于当前账号或位置已变动，请重新打开文件夹。");
  }

  enum Action {
    READ,
    UNREAD,
    STAR,
    UNSTAR,
    MOVE
  }

  static final class BatchResult {
    final int requested, completed, skipped;
    final Exception failure;

    BatchResult(int total, int done, int ignored, Exception error) {
      requested = total;
      completed = done;
      skipped = ignored;
      failure = error;
    }
  }

  // Preflight all local bindings. Stop at the first unconfirmed server change; never retry a move
  // here.
  BatchResult batch(Collection<Item> original, Action action, String destination) {
    ArrayList<Item> items = new ArrayList<>(original);
    int done = 0, skipped = 0;
    try {
      if (action == null) throw new Notice("未指定操作。");
      if (action == Action.MOVE
          && (destination == null || destination.isEmpty() || STAR.equals(destination)))
        throw new Notice("目标必须是邮箱里的文件夹。");
      for (Item item : items) checkBinding(item);
      Set<String> visited = new HashSet<>();
      for (Item a : items) {
        if (Thread.currentThread().isInterrupted()) throw new InterruptedIOException("cancelled");
        if (!visited.add(a.folder + "\0" + a.validity + "\0" + a.uid)) {
          skipped++;
          continue;
        }
        if (action == Action.MOVE) {
          if (destination.equals(a.folder)) {
            skipped++;
            continue;
          }
          move(a, destination);
        } else {
          flag(
              a,
              action == Action.STAR || action == Action.UNSTAR,
              action == Action.STAR || action == Action.READ);
        }
        done++;
      }
      return new BatchResult(items.size(), done, skipped, null);
    } catch (Exception error) {
      return new BatchResult(items.size(), done, skipped, error);
    }
  }

  // Pure Java helpers shared by Android and tests. Never carry Bcc or attachments into a reply.
  static Outgoing reply(Item item, String me, boolean all) throws Exception {
    Outgoing o = new Outgoing();
    o.subject = prefix(item.subject, "Re: ");
    o.replyId = item.messageId;
    LinkedHashMap<String, String> to = new LinkedHashMap<>(), cc = new LinkedHashMap<>();
    String target = item.reply.isEmpty() ? item.email : item.reply;
    if (SENT.equals(item.folder) && item.email.equalsIgnoreCase(me)) target = item.to;
    for (InternetAddress a : addresses(target))
      to.put(a.getAddress().toLowerCase(Locale.ROOT), a.getAddress());
    if (all) {
      String mine = me.toLowerCase(Locale.ROOT);
      to.remove(mine);
      for (String field : new String[] {item.to, item.cc})
        for (InternetAddress a : addresses(field)) {
          String key = a.getAddress().toLowerCase(Locale.ROOT);
          if (!key.equals(mine) && !to.containsKey(key)) cc.putIfAbsent(key, a.getAddress());
        }
      if (to.isEmpty() && !cc.isEmpty()) {
        to.putAll(cc);
        cc.clear();
      }
    }
    o.to = String.join(", ", to.values());
    o.cc = String.join(", ", cc.values());
    return o;
  }

  static String prefix(String title, String prefix) {
    return title.regionMatches(true, 0, prefix, 0, prefix.length()) ? title : prefix + title;
  }

  private IMAPMessage message(Item a) throws Exception {
    checkBinding(a);
    IMAPFolder f = connected(a.folder);
    if (f == null) throw new MessageRemovedException();
    if (f.getUIDValidity() != a.validity) throw new MessageRemovedException();
    IMAPMessage m = (IMAPMessage) f.getMessageByUID(a.uid);
    if (m == null || m.isExpunged()) throw new MessageRemovedException();
    m.setPeek(true);
    return m;
  }

  Body open(Item a) throws Exception {
    Body result = parse(message(a));
    for (FilePart part : result.files) part.origin = a;
    return result;
  }

  void flag(Item a, boolean star, boolean value) throws Exception {
    IMAPMessage m = message(a);
    if (folder.getMode() != Folder.READ_WRITE) throw new ReadOnlyFolderException(folder);
    m.setFlag(star ? Flags.Flag.FLAGGED : Flags.Flag.SEEN, value);
  }

  static String emails(Address[] items) {
    StringJoiner r = new StringJoiner(", ");
    if (items != null)
      for (Address a : items)
        if (a instanceof InternetAddress) r.add(clean(((InternetAddress) a).getAddress()));
    return r.toString();
  }

  void move(Item a, String target) throws Exception {
    if (target.equals(a.folder)) throw new Notice("邮件已在这个文件夹中。");
    IMAPMessage m = message(a);
    if (folder.getMode() != Folder.READ_WRITE) throw new ReadOnlyFolderException(folder);
    boolean nativeMove = store.hasCapability("MOVE");
    if (!nativeMove && !store.hasCapability("UIDPLUS"))
      throw new Notice("这个账号不支持安全的单封移动操作，邮件保留在原处。");
    if (m.isSet(Flags.Flag.DELETED)) throw new MessageRemovedException();
    IMAPFolder dest = resolve(target, true);
    if (dest.getFullName().equals(folder.getFullName())) throw new Notice("邮件已在这个文件夹中。");
    Message[] one = {m};
    // Mail maintains message numbers until the next SELECT after a move.
    selected = null;
    if (nativeMove) folder.moveMessages(one, dest);
    else {
      // Never EXPUNGE a whole mailbox. Restrict removal to the copied UID.
      folder.copyMessages(one, dest);
      try {
        m.setFlag(Flags.Flag.DELETED, true);
        folder.expunge(one);
      } catch (MessagingException ex) {
        throw new Notice("目标文件夹可能已有副本。请先刷新两个文件夹，再决定是否重试。");
      }
    }
  }

  static final class Outgoing {
    String to = "", cc = "", bcc = "", subject = "", body = "", replyId = "";
    final List<String> names = new ArrayList<>();
    final List<byte[]> parts = new ArrayList<>();
  }

  static InternetAddress[] addresses(String input) throws Exception {
    if (input.trim().isEmpty()) return new InternetAddress[0];
    if (input.indexOf('\n') >= 0 || input.indexOf('\r') >= 0) throw new Notice("地址中不能含换行。");
    String text = input.replace('，', ',').replace('；', ',').replace(';', ',');
    InternetAddress[] result = InternetAddress.parse(text, true);
    for (InternetAddress a : result) {
      a.validate();
      if (a.isGroup() || !a.getAddress().contains("@")) throw new Notice("请填写完整的邮箱地址。");
    }
    return result;
  }

  static MimeMessage make(Session s, String account, Outgoing draft, boolean save)
      throws Exception {
    MimeMessage m = new MimeMessage(s);
    m.setFrom(new InternetAddress(account, true));
    InternetAddress[] to = addresses(draft.to);
    if (!save && to.length == 0) throw new Notice("请填写收件人地址。");
    m.setRecipients(Message.RecipientType.TO, to);
    m.setRecipients(Message.RecipientType.CC, addresses(draft.cc));
    m.setRecipients(Message.RecipientType.BCC, addresses(draft.bcc));
    m.setSubject(clean(draft.subject), "UTF-8");
    m.setSentDate(new Date());
    if (draft.replyId.matches("<[^<>\\s]+@[^<>\\s]+>")) {
      m.setHeader("In-Reply-To", draft.replyId);
      m.setHeader("References", draft.replyId);
    }
    if (draft.parts.isEmpty()) m.setText(draft.body, "UTF-8");
    else {
      MimeMultipart mixed = new MimeMultipart("mixed");
      MimeBodyPart text = new MimeBodyPart();
      text.setText(draft.body, "UTF-8");
      mixed.addBodyPart(text);
      int size = 0;
      if (draft.parts.size() > 6 || draft.parts.size() != draft.names.size())
        throw new Notice("请检查附件列表，每封最多 6 个。");
      for (int i = 0; i < draft.parts.size(); i++) {
        byte[] bytes = draft.parts.get(i);
        if ((size += bytes.length) > 15 * 1024 * 1024) throw new Notice("附件合计请控制在 15 MB 内。");
        MimeBodyPart file = new MimeBodyPart();
        file.setDataHandler(
            new javax.activation.DataHandler(
                new javax.mail.util.ByteArrayDataSource(bytes, "application/octet-stream")));
        file.setFileName(MimeUtility.encodeText(clean(draft.names.get(i)), "UTF-8", null));
        file.setDisposition(Part.ATTACHMENT);
        mixed.addBodyPart(file);
      }
      m.setContent(mixed);
    }
    if (save) {
      m.setFlag(Flags.Flag.DRAFT, true);
      m.setFlag(Flags.Flag.SEEN, true);
    }
    m.saveChanges();
    return m;
  }

  void draft(Outgoing out) throws Exception {
    MimeMessage m = make(Session.getInstance(new Properties()), login, out, true);
    IMAPFolder dest = resolve(DRAFT, true);
    dest.appendMessages(new Message[] {m});
    if (DRAFT.equals(selected)) selected = null;
  }

  void send(Outgoing out) throws Exception {
    submit(out, SMTP, SUBMISSION);
  }

  // The test suite supplies an isolated loopback submission service.
  void submit(Outgoing out, String server, int submissionPort) throws Exception {
    Properties p = new Properties();
    p.setProperty("mail.smtps.auth", "true");
    p.setProperty("mail.smtps.auth.mechanisms", "PLAIN LOGIN");
    p.setProperty("mail.smtps.ssl.enable", "true");
    p.setProperty("mail.smtps.ssl.checkserveridentity", "true");
    p.setProperty("mail.smtps.connectiontimeout", "12000");
    p.setProperty("mail.smtps.timeout", "25000");
    p.setProperty("mail.smtps.writetimeout", "35000");
    p.setProperty("mail.smtps.quitwait", "false");
    p.setProperty("mail.smtps.localhost", "[127.0.0.1]");
    Session s = Session.getInstance(p);
    MimeMessage message = make(s, login, out, false);
    Transport t =
        new com.sun.mail.smtp.SMTPSSLTransport(
            s, new URLName("smtps", server, submissionPort, null, null, null));
    try {
      t.connect(server, submissionPort, login, password);
      t.sendMessage(message, message.getAllRecipients());
    } finally {
      try {
        t.close();
      } catch (MessagingException ignored) {
      }
    }
  }

  static Body parse(Part m) throws Exception {
    Body result = new Body();
    parsePart(m, result, new int[0]);
    return result;
  }

  static void parsePart(Part p, Body out, int[] path) throws Exception {
    if (path.length > 14 || --out.parts < 0) {
      out.truncated = true;
      return;
    }
    String name = decoded(p.getFileName());
    String disposition = p.getDisposition();
    if (Part.ATTACHMENT.equalsIgnoreCase(disposition)
        || !name.isEmpty()
        || (!p.isMimeType("multipart/*")
            && !p.isMimeType("text/plain")
            && !p.isMimeType("text/html"))) {
      if (name.isEmpty())
        name = "附件-" + (out.files.size() + 1) + (p.isMimeType("message/rfc822") ? ".eml" : "");
      name = name.replaceAll("[/\\\\:*?\"<>|]", "_");
      if (name.length() > 150) name = name.substring(0, 150);
      out.files.add(new FilePart(name, p.getSize(), path));
      return;
    }
    if (p.isMimeType("multipart/*")) {
      Object v = p.getContent();
      if (!(v instanceof Multipart)) return;
      Multipart mp = (Multipart) v;
      for (int i = 0; i < mp.getCount(); i++) {
        if (out.parts < 1) {
          out.truncated = true;
          break;
        }
        int[] sub = Arrays.copyOf(path, path.length + 1);
        sub[path.length] = i;
        parsePart(mp.getBodyPart(i), out, sub);
      }
      return;
    }
    boolean plain = p.isMimeType("text/plain");
    if (!plain && !out.plain.trim().isEmpty()) return;
    if (out.remaining == 0) {
      out.truncated = true;
      return;
    }
    Charset cs = StandardCharsets.UTF_8;
    try {
      String enc = new ContentType(p.getContentType()).getParameter("charset");
      if (enc != null)
        cs =
            Charset.forName(
                enc.equalsIgnoreCase("GB2312") ? "GB18030" : MimeUtility.javaCharset(enc));
    } catch (Exception ignored) {
    }
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (InputStream stream = p.getInputStream()) {
      byte[] buf = new byte[8192];
      while (out.remaining > 0) {
        int n = stream.read(buf, 0, Math.min(out.remaining, buf.length));
        if (n < 0) break;
        bytes.write(buf, 0, n);
        out.remaining -= n;
      }
      if (out.remaining == 0) out.truncated = true;
    }
    String text = new String(bytes.toByteArray(), cs).trim();
    if (plain) out.plain += (out.plain.isEmpty() ? "" : "\n\n") + text;
    else out.html += text;
  }

  void save(Item item, FilePart file, OutputStream output) throws Exception {
    if (file.origin != item) throw new Notice("附件与当前邮件不匹配，请重新打开邮件。");
    Part p = message(item);
    for (int index : file.indexes) p = ((Multipart) p.getContent()).getBodyPart(index);
    try (InputStream in = p.getInputStream()) {
      int total = 0, n;
      byte[] buf = new byte[32768];
      while ((n = in.read(buf)) != -1) {
        total += n;
        if (total > LIMIT) throw new EOFException("attachment size");
        output.write(buf, 0, n);
      }
    }
  }

  public void close() {
    if (folder != null)
      try {
        folder.close(false);
      } catch (Exception ignored) {
      }
    if (store != null)
      try {
        store.close();
      } catch (Exception ignored) {
      }
    folder = null;
    store = null;
    selected = null;
    routes = null;
  }
}
