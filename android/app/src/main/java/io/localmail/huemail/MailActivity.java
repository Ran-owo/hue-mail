package io.localmail.huemail;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.*;
import android.text.*;
import android.text.method.*;
import android.view.*;
import android.view.inputmethod.EditorInfo;
import android.widget.*;
import java.io.*;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;
import javax.mail.*;
import javax.net.ssl.SSLException;

public final class MailActivity extends Screen {
  final ExecutorService worker = Executors.newSingleThreadExecutor();
  Vault vault;
  Mailbox box;
  Mailbox.Page data;
  Mailbox.Item opened;
  Mailbox.FilePart chosen;
  EditText email, pass, search;
  Switch remember;
  TextView submit, feedback, headerCount, load;
  ListView list;
  int version, limit = Mailbox.PAGE;
  volatile boolean busy;
  boolean demo;
  String account = "", query = "";
  final ArrayList<Mailbox.Item> visible = new ArrayList<>();
  final Rows rows = new Rows();

  boolean offline, stored, starting, syncing;
  String category = "";
  MailSnapshot snapshot = new MailSnapshot();
  Mailbox.Page incoming;
  String pendingNotice;
  final Map<String, MailSnapshot> sessions = new HashMap<>();

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    vault = new Vault(this);
    if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
    startup(getIntent().getStringExtra("mailbox"));
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    if (starting
        || busy
        || data == null
        || demo
        || editor != null
        || opened != null
        || !selected.isEmpty()) return;
    String id = intent.getStringExtra("mailbox");
    if (id == null) return;
    for (String name : clients.keySet())
      if (id.equals(OfflineStore.id(name))) {
        dismiss();
        leaveResearch();
        if (name.equals(account)) {
          if (!location.equals(Mailbox.IN)) navigate(Mailbox.IN);
          else refresh(false);
        } else switchTo(name);
        return;
      }
  }

  void startup(String requested) {
    starting = true;
    LinearLayout splash = column();
    splash.setGravity(Gravity.CENTER);
    ImageView logo = add(splash, new ImageView(this), 110, 110);
    logo.setImageResource(R.drawable.hue_mark);
    block(splash, center("hmail", 32, NAVY, true), 5);
    TextView subtitle = block(splash, center("", 13, SOFT, false), 15);
    show(splash);
    logo.setScaleX(.87f);
    logo.setScaleY(.87f);
    logo.animate()
        .scaleX(1)
        .scaleY(1)
        .setDuration(415)
        .setInterpolator(new android.view.animation.OvershootInterpolator(.8f))
        .start();
    long start = SystemClock.uptimeMillis();
    task(
        () -> {
          List<String[]> all = vault.accounts();
          if (requested != null)
            for (int i = 0; i < all.size(); i++)
              if (OfflineStore.id(all.get(i)[0]).equals(requested)) {
                Collections.swap(all, 0, i);
                break;
              }
          MailSnapshot cached =
              all.isEmpty() ? new MailSnapshot() : new OfflineStore(this, all.get(0)[0]).load();
          return new AbstractMap.SimpleEntry<>(all, cached);
        },
        loaded -> {
          splash.postDelayed(
              () -> {
                if (isDestroyed() || isFinishing() || !starting) return;
                List<String[]> saved = loaded.getKey();
                for (String[] pair : saved) clients.put(pair[0], new Mailbox(pair[0], pair[1]));
                snapshot = loaded.getValue();
                SessionPolicy.Route route =
                    SessionPolicy.start(!saved.isEmpty(), !snapshot.inbox.items.isEmpty());
                if (route == SessionPolicy.Route.LOGIN) {
                  login("");
                  return;
                }
                account = saved.get(0)[0];
                box = clients.get(account);
                stored = true;
                sessions.put(account, snapshot);
                if (route == SessionPolicy.Route.CACHED) {
                  starting = false;
                  offline = true;
                  data = snapshot.inbox;
                  inbox();
                  syncCached();
                  return;
                }
                subtitle.setText("正在同步收件箱…");
                coldConnect(subtitle);
              },
              Math.max(
                  0,
                  (android.animation.ValueAnimator.areAnimatorsEnabled() ? 410 : 0)
                      - (SystemClock.uptimeMillis() - start)));
        },
        e -> login(""));
  }

  void coldConnect(TextView subtitle) {
    Mailbox b = box;
    subtitle.setText("正在同步收件箱…");
    task(
        () -> b.list(Mailbox.PAGE),
        p -> {
          starting = false;
          offline = false;
          data = p;
          inbox();
          persist();
        },
        err -> {
          if (SessionPolicy.result(false, err instanceof AuthenticationFailedException, false)
              == SessionPolicy.Route.LOGIN) {
            expired();
            return;
          }
          subtitle.setText("暂时无法连接邮箱");
          LinearLayout panel = menuSheet("连接未完成");
          block(panel, text(problem(err), 14, SOFT, false), 12);
          menuRow(panel, "refresh", "重新连接", "", () -> coldConnect(subtitle));
          menuRow(
              panel,
              "user",
              "切换账号或重新登录",
              "",
              () -> {
                String user = account;
                disconnect();
                login(user);
              });
          tap(
              subtitle,
              () -> {
                if (!busy) coldConnect(subtitle);
              });
        });
  }

  void expired() {
    String previous = account;
    clients.remove(previous);
    forget(previous, false);
    disconnect();
    login(previous);
    warn("客户端授权已失效，请重新输入授权码。");
  }

  void syncCached() {
    if (!offline || syncing || box == null) return;
    syncing = true;
    status("正在同步…");
    Mailbox b = box;
    worker.execute(
        () -> {
          try {
            Mailbox.Page p = b.list(Mailbox.PAGE);
            runOnUiThread(
                () -> {
                  if (isDestroyed() || b != box || !offline) return;
                  syncing = false;
                  incoming = p;
                  if (opened == null) acceptSync();
                });
          } catch (Exception error) {
            runOnUiThread(
                () -> {
                  if (isDestroyed() || b != box) return;
                  syncing = false;
                  if (SessionPolicy.result(
                          false, error instanceof AuthenticationFailedException, true)
                      == SessionPolicy.Route.LOGIN) {
                    expired();
                    return;
                  }
                  applyFilter(false);
                  toast("当前显示本机缓存，点刷新可重新连接");
                });
          }
        });
  }

  void acceptSync() {
    if (incoming == null) return;
    if (!selected.isEmpty()) {
      selected.clear();
      selectionState();
    }
    data = incoming;
    incoming = null;
    offline = false;
    scheduleResearch();
    limit = Mailbox.PAGE;
    applyFilter(false);
    persist();
  }

  void forget(String user, boolean eraseResearch) {
    if (user == null || user.isEmpty()) return;
    vault.remove(user);
    NewMailJob.disable(this, user);
    sessions.remove(user);
    recent.remove(user);
    people.remove(user);
    worker.execute(() -> {
      new OfflineStore(this,user).clear();
      if (eraseResearch) ResearchSync.clear(this,user);
      else if (Mailbox.school(user)) ResearchSync.enable(this,user,false);
    });
  }

  boolean remembered(String name) {
    for (String[] pair : vault.accounts()) if (pair[0].equals(name)) return true;
    return false;
  }

  void sessionFor(String name, MailSnapshot disk) {
    offline = false;
    incoming = null;
    syncing = false;
    if (research != null) research.reset();
    stored = !demo && remembered(name);
    snapshot = sessions.computeIfAbsent(name, k -> stored ? disk : new MailSnapshot());
  }

  void persist() {
    if (demo || !stored || account.isEmpty() || data == null) return;
    if (!offline && Mailbox.IN.equals(location) && serverQuery.isEmpty()) snapshot.replace(data);
    MailSnapshot copy = new MailSnapshot();
    copy.inbox.items.addAll(snapshot.inbox.items);
    copy.inbox.generation = snapshot.inbox.generation;
    copy.texts.putAll(snapshot.texts);
    copy.pins.addAll(snapshot.pins);
    String user = account;
    worker.execute(
        () -> {
          try {
            new OfflineStore(this, user).write(copy);
          } catch (Exception ignored) {
          }
        });
  }

  boolean readonly() {
    if (!offline) return false;
    toast("离线阅读中，联网后点刷新即可同步");
    return true;
  }

  void newMailSetting() {
    if (demo || !stored) {
      toast("请先登录并开启在本机加密保存登录信息");
      return;
    }
    if (NewMailJob.enabled(this, account)) {
      NewMailJob.disable(this, account);
      toast("新邮件提醒已关闭");
      return;
    }
    sheet(
        "开启新邮件提醒？",
        "hmail 将在后台按约 15 分钟的间隔检查该账号，系统可能延后执行。通知不会显示邮件正文或验证码。",
        "开启",
        () -> {
          if (Build.VERSION.SDK_INT >= 33
              && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                  != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            pendingNotice = account;
            requestPermissions(new String[] {android.Manifest.permission.POST_NOTIFICATIONS}, 323);
          } else enableAlerts();
        });
  }

  void enableAlerts() {
    if (busy || demo || !stored || box == null) return;
    Mailbox b = box;
    task(
        b::notificationPage,
        baseline -> {
          boolean ok = NewMailJob.enable(this, account, baseline);
          toast(ok ? "新邮件提醒已开启" : "无法开启，请检查系统通知设置");
        },
        e -> toast("未能建立新邮件基准，请联网后重试"));
  }

  @Override
  public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
    super.onRequestPermissionsResult(request, permissions, results);
    if (request != 323) return;
    if (account.equals(pendingNotice)
        && results.length > 0
        && results[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) enableAlerts();
    else toast("未开启新邮件提醒");
    pendingNotice = null;
  }

  void codeAction(Mailbox.Item m, LinearLayout article, String body) {
    String digits = MailRules.code(m.subject, body);
    if (digits.isEmpty()) return;
    TextView copy =
        action(
            "复制验证码   " + digits,
            false,
            () -> {
              ClipData clip = ClipData.newPlainText("验证码", digits);
              PersistableBundle flags = new PersistableBundle();
              flags.putBoolean("android.content.extra.IS_SENSITIVE", true);
              clip.getDescription().setExtras(flags);
              getSystemService(android.content.ClipboardManager.class).setPrimaryClip(clip);
              toast("验证码已复制");
            });
    int index = Math.max(0, article.getChildCount() - 1);
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(FULL, AUTO);
    lp.topMargin = d(12);
    article.addView(copy, index, lp);
  }

  void login(String address) {
    starting = false;
    offline = false;
    syncing = false;
    incoming = null;
    stored = false;
    category = "";
    snapshot = new MailSnapshot();
    serverQuery = "";
    localPage = null;
    location = Mailbox.IN;
    selected.clear();
    revealed = null;
    starOnly = false;
    contactFilter = "";
    unreadOnly = false;
    samples.clear();
    customs.clear();
    reloadPending = false;
    editor = null;
    currentBody = null;
    detailFace = null;
    detailStar = null;
    if (pageSlide != null) pageSlide.stop();
    pageSlide = null;
    openingFolder = null;
    dock = null;
    research = null;
    refreshButton = null;
    headerCount = null;
    title = null;
    unreadToggle = null;
    load = null;

    root.reading = false;
    demo = false;
    opened = null;
    chosen = null;
    data = null;
    visible.clear();
    query = "";
    limit = Mailbox.PAGE;
    account = "";
    list = null;
    search = null;

    LinearLayout holder = column();
    holder.setGravity(Gravity.CENTER);
    pad(holder, 0, 25, 20);
    holder.setFocusableInTouchMode(true);
    int w = width(402, 19);
    ImageView emblem = new ImageView(this);
    emblem.setImageResource(R.drawable.hue_mark);
    emblem.setScaleType(ImageView.ScaleType.FIT_CENTER);
    emblem.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
    add(holder, emblem, 108, 108);
    TextView wordmark =
        add(holder, center(getString(R.string.name), 34, NAVY, true), FULL, AUTO, 4, 0);
    wordmark.setLetterSpacing(.008f);
    wordmark.setTextDirection(View.TEXT_DIRECTION_LTR);
    wordmark.setAllCaps(false);
    LinearLayout card = add(holder, column(), w, AUTO, 26, 0);
    root.coat(card, 34, Glass.PANEL);
    pad(card, 18, 20, 18);
    LinearLayout first = block(card, row(), 0);
    root.coat(first, 20, Glass.LIGHT);
    pad(first, 14, 0, 0);
    add(first, glyph("mail"), 21, 54);
    gap(first, 10);
    email =
        add(
            first,
            field("邮箱账号", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS),
            0,
            54,
            0,
            1);
    email.setAutofillHints(View.AUTOFILL_HINT_USERNAME);
    email.setImeOptions(EditorInfo.IME_ACTION_NEXT | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
    email.setText(address);
    TextView suffix = add(first, one("@hue.edu.cn", 14, SOFT, false), AUTO, AUTO);
    suffix.setVisibility(address.contains("@") ? View.GONE : View.VISIBLE);
    email.addTextChangedListener(
        new Watch(s -> suffix.setVisibility(s.contains("@") ? View.GONE : View.VISIBLE)));
    LinearLayout second = block(card, row(), 12);
    root.coat(second, 20, Glass.LIGHT);
    second.setPadding(d(14), 0, d(2), 0);
    add(second, glyph("lock"), 21, 54);
    gap(second, 10);
    pass =
        add(
            second,
            field("客户端授权码", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD),
            0,
            54,
            0,
            1);
    pass.setTypeface(Typeface.DEFAULT);
    pass.setAutofillHints(View.AUTOFILL_HINT_PASSWORD);
    pass.setOnEditorActionListener(
        (v, id, ev) -> {
          if (id == EditorInfo.IME_ACTION_DONE) {
            manual();
            return true;
          }
          return false;
        });
    Symbol eye = add(second, glyph("eye"), 46, 52);
    eye.setContentDescription("显示或隐藏授权码");
    tap(
        eye,
        () -> {
          eye.setSelected(!eye.isSelected());
          eye.invalidate();
          pass.setTransformationMethod(
              eye.isSelected()
                  ? HideReturnsTransformationMethod.getInstance()
                  : PasswordTransformationMethod.getInstance());
          pass.setSelection(pass.length());
        });
    remember = new Switch(this);
    remember.setText("加密记住登录并缓存邮件");
    remember.setTextSize(13);
    remember.setTextColor(SOFT);
    remember.setChecked(false);
    styleSwitch(remember);
    remember.setPadding(d(6), 0, d(6), 0);
    add(card, remember, FULL, 52, 3, 0);
    feedback = block(card, text("", 13, RED, false), 2);
    feedback.setVisibility(View.GONE);
    submit = block(card, action("登录邮箱", true, this::manual), 6);
    LinearLayout links = add(holder, row(), w, AUTO, 10, 0);
    TextView help = add(links, center("登录帮助", 14, NAVY, true), 0, 48, 0, 1);
    tap(help, this::help);
    View line = add(links, new View(this), 1, 14);
    line.setBackgroundColor(0x5050709a);
    TextView preview = add(links, center("预览收件箱", 14, NAVY, true), 0, 48, 0, 1);
    tap(
        preview,
        () -> {
          if (!busy) {
            pass.setText("");
            startDemo();
          }
        });
    if (!vault.accounts().isEmpty()) {
      TextView old = add(holder, center("切换已保存的账号", 14, ACCENT, true), FULL, 42);
      tap(
          old,
          () -> {
            if (!busy) savedAccounts();
          });
    }
    TextView note = add(holder, center("个人版  ·  IMAP 加密直连", 12, SOFT, false), FULL, AUTO, 10, 0);
    note.setContentDescription(getString(R.string.name) + " 个人版，非学校官方应用");
    FrameLayout entry = new FrameLayout(this);
    entry.addView(scroll(holder), new FrameLayout.LayoutParams(FULL, FULL));
    FrameLayout.LayoutParams placement =
        new FrameLayout.LayoutParams(d(44), d(44), Gravity.END | Gravity.TOP);
    placement.topMargin = d(12);
    placement.setMarginEnd(d(15));
    entry.addView(appearance(), placement);
    show(entry);
    holder.requestFocus();
  }

  void help() {
    sheet(
        "如何登录",
        "请输入湖北第二师范学院的校园邮箱。如果后缀是 @hue.edu.cn，只需填前面的账号。\n\n"
            + "首次使用时，在腾讯企业邮箱的「设置 → 收发信设置」开启 IMAP 服务，再到「邮箱绑定」生成客户端专用密码或授权码。菜单名称以账号实际显示为准。\n\n"
            + "若找不到该选项，请向学校信息化部门确认是否允许第三方客户端。请勿输入校园统一认证密码。\n\n"
            + "本应用由个人制作，通过 TLS 直连 imap.exmail.qq.com，端口 993。仅在你打开保存开关后，才会在本机加密保存登录信息。",
        "知道了",
        () -> {});
  }

  void warn(String msg) {
    feedback.setText(msg);
    feedback.setVisibility(View.VISIBLE);
  }

  void manual() {
    if (busy) {
      cancelLogin();
      return;
    }
    String a = Mailbox.address(email.getText().toString()), key = pass.getText().toString().trim();
    if (a.isEmpty()) {
      warn("请输入有效的校园邮箱账号。");
      email.requestFocus();
      return;
    }
    if (key.isEmpty()) {
      warn("请输入邮箱客户端授权码。");
      pass.requestFocus();
      return;
    }
    if (key.indexOf('\r') >= 0 || key.indexOf('\n') >= 0) {
      warn("授权码不能包含换行。");
      return;
    }
    connect(a, key, false);
  }

  void connect(String user, String secret, boolean automatic) {
    hideKeys();
    feedback.setVisibility(View.GONE);
    email.setEnabled(false);
    pass.setEnabled(false);
    remember.setEnabled(false);
    submit.setText("正在连接  ·  点此取消");
    Mailbox b = new Mailbox(user, secret);
    box = b;
    boolean saving = remember.isChecked();
    task(
        () ->
            new AbstractMap.SimpleEntry<>(
                b.list(Mailbox.PAGE),
                saving ? new OfflineStore(this, user).load() : new MailSnapshot()),
        p -> {
          account = user;
          clients.put(user, b);
          data = p.getKey();
          pass.setText("");
          if (!automatic && remember.isChecked())
            try {
              vault.save(user, secret);
            } catch (Exception e) {
              vault.remove(user);
              toast("本机未能保存登录信息，下次需要重新登录");
            }
          if (!remember.isChecked()) forget(user, false);
          sessionFor(user, p.getValue());
          inbox();
          persist();
        },
        e -> {
          disconnect();
          if (e instanceof AuthenticationFailedException && automatic) {
            forget(user, false);
            clients.remove(user);
          }
          unlock();
          warn(problem(e));
        });
  }

  void unlock() {
    submit.setText("登录邮箱");
    email.setEnabled(true);
    pass.setEnabled(true);
    remember.setEnabled(true);
  }

  void cancelLogin() {
    disconnect();
    unlock();
    warn("已取消连接。");
  }

  void disconnect() {
    root.removeCallbacks(pushResearch);
    version++;
    openingFolder = null;
    busy = false;
    Mailbox old = box;
    box = null;
    if (old != null) worker.execute(old::close);
  }

  <T> void task(Callable<T> call, Consumer<T> done, Consumer<Exception> fail) {
    if (busy) return;
    int ticket = ++version;
    busy = true;
    worker.execute(
        () -> {
          try {
            T answer = call.call();
            runOnUiThread(
                () -> {
                  if (ticket == version && !isDestroyed()) {
                    busy = false;
                    done.accept(answer);
                  }
                });
          } catch (Exception e) {
            runOnUiThread(
                () -> {
                  if (ticket == version && !isDestroyed()) {
                    busy = false;
                    fail.accept(e);
                  }
                });
          }
        });
  }

  String problem(Exception e) {
    if (e instanceof Mailbox.Notice) return e.getMessage();
    if (e instanceof javax.mail.internet.AddressException) return "请检查邮箱地址。";
    if (e instanceof AuthenticationFailedException) return "登录未通过。请核对邮箱和客户端授权码，并确认已开启 IMAP 服务。";
    if (e instanceof MessageRemovedException) return "邮件已变动，请返回收件箱刷新。";
    if (e instanceof ReadOnlyFolderException) return "该邮箱仅允许读取，无法修改标记。";
    if (e instanceof EOFException) return "附件过大或下载中断，请检查保存的文件。";
    Throwable cause = e;
    for (int i = 0; i < 8 && cause != null; i++, cause = cause.getCause()) {
      if (cause instanceof SSLException) return "无法验证服务器的安全连接，请检查手机日期和网络。";
      if (cause instanceof java.net.SocketTimeoutException) return "连接超时，请换个网络重试。";
      if (cause instanceof java.net.UnknownHostException
          || cause instanceof java.net.ConnectException) return "暂时连接不到邮箱服务器，请检查网络后重试。";
    }
    return "未能完成操作，请检查网络、客户端授权码和 IMAP 访问权限。";
  }

  void logout() {
    String previous = demo ? "" : account;
    if (!demo) {
      forget(account, true);
      clients.remove(account);
    } else {
      for (String k : testBoxes.keySet()) {
        sessions.remove(k);
        recent.remove(k);
        people.remove(k);
        pins.remove(k);
      }
    }
    recent.remove(account);
    people.remove(account);
    testBoxes.clear();
    dismiss();
    disconnect();
    login(previous);
  }

  String location = Mailbox.IN;
  boolean unreadOnly;
  final ArrayList<Mailbox.Item> samples = new ArrayList<>();
  final ArrayList<String> customs = new ArrayList<>();
  TextView title, unreadToggle;
  Symbol refreshButton;
  WritePane editor;
  boolean reloadPending;
  String currentBody;
  final LinkedHashMap<String, Mailbox> clients = new LinkedHashMap<>();
  final Map<String, LinkedList<Mailbox.Item>> recent = new HashMap<>();
  final Map<String, LinkedHashSet<String>> people = new HashMap<>();
  final Map<String, ArrayList<Mailbox.Item>> testBoxes = new LinkedHashMap<>();

  LinkedHashSet<String> senders() {
    return people.computeIfAbsent(account, k -> new LinkedHashSet<>());
  }

  LinkedList<Mailbox.Item> history() {
    return recent.computeIfAbsent(account, k -> new LinkedList<>());
  }

  void rememberOpened(Mailbox.Item m) {
    LinkedList<Mailbox.Item> h = history();
    h.removeIf(
        a -> a == m || a.uid == m.uid && a.validity == m.validity && a.folder.equals(m.folder));
    h.addFirst(m);
    if (h.size() > 24) h.removeLast();
  }

  void recentList() {
    LinearLayout p = menuSheet("最近阅读");
    if (history().isEmpty()) block(p, text("本次登录后打开的邮件会显示在这里。", 14, SOFT, false), 15);
    for (Mailbox.Item m : history())
      menuRow(
          p,
          "history",
          m.subject,
          "",
          () -> {
            Mailbox.Item hit = m;
            for (Mailbox.Item a : data.items)
              if (a.uid == m.uid && a.validity == m.validity && a.folder.equals(m.folder)) hit = a;
            if (hit == m && !demo) reloadPending = true;
            read(hit);
          });
  }

  private final Runnable pushResearch = this::runResearch;
  void scheduleResearch() {
    root.removeCallbacks(pushResearch);
    if (!demo && stored && !offline && box!=null && ResearchSync.enabled(this,account))
      root.postDelayed(pushResearch,4000);
  }

  void loadSenders() {
    if (demo || !stored || !Mailbox.school(account)) return;
    String user=account;
    worker.execute(() -> {
      try {
        LinkedHashSet<String> values=ResearchSync.access(this,user,s -> {
          LinkedHashSet<String> result=new LinkedHashSet<>();
          for (org.json.JSONObject row : s.list("favorite_sender")) result.add(row.getString("sender"));
          return result;
        });
        runOnUiThread(() -> {
          if (!isDestroyed() && stored && user.equals(account)) people.put(user,values);
        });
      } catch (Exception e) {
        runOnUiThread(() -> { if (user.equals(account)) toast("未能读取收藏发件人"); });
      }
    });
  }

  private void runResearch() {
    if (demo || !stored || offline || box == null || !ResearchSync.enabled(this, account)) return;
    String user = account;
    Mailbox current = box;
    worker.execute(() -> {
      ResearchSync.background(this, user, current);
      runOnUiThread(() -> {
        if (!isDestroyed() && current==box && user.equals(account)) {
          loadSenders();
          if (inResearch()) research.reload();
        }
      });
    });
  }

  void researchTodo(Mailbox.Item message) {
    ResearchPanel panel = research;
    String mid = message == null ? null : HueSync.mid(message.messageId);
    LinearLayout form = menuSheet("新建科研待办");
    EditText title = field("待办标题", InputType.TYPE_CLASS_TEXT);
    EditText project = field("课题名（可选）", InputType.TYPE_CLASS_TEXT);
    EditText note = field("备注（可选）", InputType.TYPE_CLASS_TEXT);
    EditText ddl = field("例如 2027-05-01 17:00 AoE", InputType.TYPE_CLASS_TEXT);
    for (EditText field : new EditText[] {title, project, note, ddl}) {
      add(form, field, FULL, 48, 10, 0);
      root.coat(field, 16, Glass.LIGHT);
      pad(field, 12, 0, 0);
    }
    if (message == null) project.setText(research.filter);
    if (message != null) title.setText(MailSnapshot.limit(message.subject, 200));
    String hint =
        message == null ? "" : mid == null ? "邮件缺少有效 Message-ID，此待办无法关联原信。\n" : "将关联原信，开启同步后会上传标题和邮件标识。\n";
    block(form, text(hint + "截止时间可留空。未写时区时按北京时间计算，只填日期则截至当天 23:59:59。", 14, SOFT, false), 12);
    block(
        form,
        action(
            "保存待办",
            true,
            () -> {
              String t = title.getText().toString().trim(),
                  p = project.getText().toString().trim(),
                  n = note.getText().toString().trim(),
                  d = ddl.getText().toString().trim();
              if (t.isEmpty() || t.length() > 200 || p.length() > 60 || n.length() > 500) {
                toast("标题 1 至 200 字，课题名最多 60 字，备注最多 500 字");
                return;
              }
              task(
                  () -> panel.access(s -> s.todo(p, t, n, d, null, mid)),
                  id -> {
                    if (form.isAttachedToWindow()) {
                      hideKeys();
                      dismiss();
                    }
                    panel.saved(p);
                  },
                  error ->
                      toast(
                          error instanceof java.time.DateTimeException
                                  || error instanceof IllegalArgumentException
                              ? "请检查日期、时间和时区，夏令时切换时可指定 UTC 偏移"
                              : "未能保存待办，请检查本机缓存"));
            }),
        18);
  }

  ResearchPanel research;

  boolean inResearch() {
    return research != null && research.getVisibility() == View.VISIBLE;
  }

  void showResearch() {
    if (busy || !selected.isEmpty()) {
      toast("正在处理，请稍候");
      return;
    }
    endSwipe();
    hideKeys();
    search.clearFocus();
    normal.setVisibility(View.GONE);
    contentList.setVisibility(View.GONE);
    floating.setVisibility(View.GONE);
    research.setVisibility(View.VISIBLE);
    dock.select(requestedTab());
    research.reload();
  }

  void leaveResearch() {
    if (!inResearch()) return;
    research.setVisibility(View.GONE);
    normal.setVisibility(View.VISIBLE);
    contentList.setVisibility(View.VISIBLE);
    floating.setVisibility(View.VISIBLE);
    dock.select(requestedTab());
  }

  void settings() {
    LinearLayout p = menuSheet(demo ? "预览账号" : "邮箱账号");
    block(
        p,
        text(
            demo ? "使用本地示例，不会实际发信。" : account + "\n收信 IMAP · 993     发信 SMTP · 465",
            14,
            SOFT,
            false),
        9);
    for (String name : demo ? testBoxes.keySet() : clients.keySet())
      if (!name.equals(account)) menuRow(p, "user", name, "切换", () -> switchTo(name));
    if (!demo)
      menuRow(
          p,
          "newmail",
          "新邮件提醒",
          NewMailJob.enabled(this, account)
              ? (NewMailJob.canNotify(this) ? "已开启" : "系统已关闭")
              : "未开启",
          this::newMailSetting);
    if (stored && !demo && Mailbox.school(account))
      menuRow(p,"refresh","科研同步",ResearchSync.enabled(this,account)?"已开启":"未开启",research::syncMenu);
    if (stored)
      menuRow(
          p,
          "history",
          "离线缓存",
          "已加密",
          () ->
              sheet(
                  "离线缓存",
                  "保存最近加载的最多 100 封收件箱记录，以及其中最近阅读的 30 封文字正文。每封最多约 1.9 万字符，不含附件。退出账号后会清理缓存。",
                  "清除当前缓存",
                  () -> {
                    snapshot.inbox.items.clear();
                    snapshot.texts.clear();
                    String who = account;
                    worker.execute(() -> new OfflineStore(this, who).clear());
                    toast("已清除，下次同步会重建缓存");
                    if (offline) applyFilter(false);
                  }));
    menuRow(p, "plus", "添加校园邮箱", "", this::addAccount);
    menuRow(p, dark ? "moon" : "sun", "外观", new String[] {"跟随系统", "日间", "夜间"}[mode], this::modes);
    LinearLayout feedbackRow = block(p, row(), 5);
    root.coat(feedbackRow,17,Glass.LIGHT);
    pad(feedbackRow,10,1,1);
    add(feedbackRow, new Symbol(this,"vibration",ACCENT),25,50);
    gap(feedbackRow,13);
    add(feedbackRow,one("轻触反馈",16,NAVY,false),0,AUTO,0,1);
    Switch feedbackToggle=add(feedbackRow,new Switch(this),AUTO,48);
    feedbackToggle.setContentDescription("轻触反馈");
    styleSwitch(feedbackToggle);
    feedbackToggle.setChecked(tactile.enabled);
    feedbackToggle.setOnCheckedChangeListener((v,on)->{
      tactile.enabled=on;
      getSharedPreferences("appearance",MODE_PRIVATE).edit().putBoolean("touchFeedback",on).apply();
      if(on)tactile.tick(v,false);
    });
    feedbackRow.setOnClickListener(v->feedbackToggle.toggle());
    menuRow(p, "mail", "使用说明", "", this::guide);
    block(
        p,
        action(
            demo ? "退出预览" : "退出当前账号",
            false,
            () -> {
              if (busy) {
                toast("请等当前操作完成");
                return;
              }
              if (demo) {
                logout();
                return;
              }
              sheet(
                  "退出当前账号？", "将清除本机授权码、离线缓存和科研记录，未同步的修改也会丢失。服务器记录和其他账号会保留。", "确认退出", this::logout);
            }),
        14);
  }

  void addAccount() {
    if (busy) return;
    if (demo) {
      sheet("添加真实账号", "先退出预览，再登录校园邮箱。预览中的操作不会写入服务器。", "去登录", this::logout);
      return;
    }
    LinearLayout p = menuSheet("添加校园邮箱");
    block(p, text("可填账号或完整的校园邮箱地址。", 14, SOFT, false), 8);
    EditText id =
        add(
            p,
            field("邮箱账号", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS),
            FULL,
            54,
            14,
            0);
    EditText token =
        add(
            p,
            field("客户端授权码", InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD),
            FULL,
            54,
            10,
            0);
    for (EditText v : new EditText[] {id, token}) {
      root.coat(v, 16, Glass.LIGHT);
      pad(v, 12, 0, 0);
    }
    Switch local = new Switch(this);
    local.setText("加密记住登录并缓存邮件");
    local.setTextColor(SOFT);
    styleSwitch(local);
    add(p, local, FULL, 50);
    block(
        p,
        action(
            "登录并切换",
            true,
            () -> {
              String user = Mailbox.address(id.getText().toString()),
                  secret = token.getText().toString().trim();
              if (user.isEmpty()
                  || secret.isEmpty()
                  || secret.contains("\n")
                  || secret.contains("\r")) {
                toast("请检查校园邮箱和授权码");
                return;
              }
              for (String name : clients.keySet())
                if (name.equalsIgnoreCase(user)) {
                  toast("账号已添加，请从侧栏切换");
                  return;
                }
              token.setText("");
              dismiss();
              activate(user, new Mailbox(user, secret), local.isChecked() ? secret : null);
            }),
        6);
  }

  void switchTo(String name) {
    if (busy || name.equals(account)) return;
    if (demo) {
      testBoxes.put(account, new ArrayList<>(samples));
      samples.clear();
      samples.addAll(testBoxes.get(name));
      account = name;
      location = Mailbox.IN;
      sessionFor(name, new MailSnapshot());
      demoPage();
      customs.clear();
      enterFolder();
      toast("已切换至 " + name);
      return;
    }
    Mailbox next = clients.get(name);
    if (next != null) activate(name, next, null);
  }

  void activate(String name, Mailbox next, String storeKey) {
    if (busy) return;
    status("正在连接…");
    Mailbox old = box;
    task(
        () ->
            new AbstractMap.SimpleEntry<>(
                next.list(Mailbox.PAGE), new OfflineStore(this, name).load()),
        p -> {
          if (old != null) worker.execute(old::close);
          if (storeKey != null)
            try {
              vault.save(name, storeKey);
            } catch (Exception e) {
              toast("本机未能保存登录信息");
            }
          else
            try {
              for (String[] pair : vault.accounts())
                if (pair[0].equals(name)) vault.save(pair[0], pair[1]);
            } catch (Exception ignored) {
            }
          clients.put(name, next);
          box = next;
          account = name;
          customs.clear();
          location = Mailbox.IN;
          data = p.getKey();
          reloadPending = false;
          sessionFor(name, p.getValue());
          loadSenders();
          scheduleResearch();
          persist();
          enterFolder();
          toast("已切换至 " + name);
        },
        e -> {
          worker.execute(next::close);
          applyFilter(false);
          if (e instanceof AuthenticationFailedException) {
            forget(name, false);
            clients.remove(name);
          }
          sheet("未能切换账号", problem(e), "知道了", () -> {});
        });
  }

  void savedAccounts() {
    LinearLayout p = menuSheet("已保存的账号");
    for (String[] a : vault.accounts()) {
      menuRow(
          p,
          "user",
          a[0],
          "登录",
          () -> {
            if (!busy) {
              email.setText(a[0]);
              remember.setChecked(true);
              connect(a[0], a[1], true);
            }
          });
    }
    menuRow(
        p,
        "trash",
        "清除本机所有登录信息",
        "",
        () ->
            sheet(
                "清除所有登录信息？",
                "将删除已保存账号的本机科研记录，包括未同步的修改。服务器记录会保留。",
                "确认清除",
                () -> {
                  for (String[] a : vault.accounts()) forget(a[0], true);
                  vault.clear();
                  clients.clear();
                  login("");
                }));
  }

  void guide() {
    sheet(
        "使用说明",
        "打开正文会自动标为已读，点信封可改回未读。列表只读取摘要，不改变状态。\n\n"
            + "输入关键字会搜索已加载的邮件，在键盘上点搜索可查当前文件夹的主题和收发件人。\n\n"
            + "右滑可切换已读、星标或移动。左滑可归档、打开更多或移至已删除。长按或点头像多选，顶部可全选当前列表。\n\n"
            + "底部可点按或按住滑动切换，松手后打开对应页面。所有文件夹都在左上角侧栏。点右上角头像可关闭轻触反馈。\n\n"
            + "星标汇集收件箱和归档。优先使用已有的归档目录，缺少时创建「归档」。左上角打开侧栏，点笔形按钮编辑收藏夹。\n\n"
            + "回复和转发只引用可见正文，附件需重新添加。发信前请核对收件人。",
        "知道了",
        () -> {});
  }

  String icon(String k) {
    switch (k) {
      case Mailbox.IN:
        return "inbox";
      case Mailbox.ARCH:
        return "archive";
      case Mailbox.STAR:
        return "star";
      case Mailbox.DRAFT:
        return "compose";
      case Mailbox.SENT:
        return "send";
      case Mailbox.TRASH:
        return "trash";
      case Mailbox.JUNK:
        return "newmail";
      default:
        return "folder";
    }
  }

  final Map<String, TextView> badges = new HashMap<>();
  final Map<String, LinkedHashSet<String>> pins = new HashMap<>();

  LinkedHashSet<String> favorites() {
    return pins.computeIfAbsent(
        account,
        a -> {
          LinkedHashSet<String> keys = new LinkedHashSet<>();
          String stored =
              getSharedPreferences("favorites", MODE_PRIVATE)
                  .getString("account." + a.hashCode(), null);
          if (stored == null)
            keys.addAll(Arrays.asList(Mailbox.IN, Mailbox.SENT, Mailbox.DRAFT, Mailbox.ARCH));
          else if (!stored.isEmpty()) keys.addAll(Arrays.asList(stored.split("\n")));
          return keys;
        });
  }

  void editPins() {
    LinearLayout p = menuSheet("编辑收藏夹");
    block(p, text("点选要显示的文件夹，再点一次可取消收藏。", 13, SOFT, false), 8);
    LinkedHashSet<String> chosen = new LinkedHashSet<>(favorites());
    ArrayList<String> keys =
        new ArrayList<>(
            Arrays.asList(
                Mailbox.IN,
                Mailbox.STAR,
                Mailbox.ARCH,
                Mailbox.SENT,
                Mailbox.DRAFT,
                Mailbox.TRASH,
                Mailbox.JUNK));
    keys.addAll(customs);
    for (String k : keys) {
      LinearLayout line = add(p, row(), FULL, 46, 2, 0);
      add(line, new Symbol(this, icon(k), ACCENT), 28, 40);
      gap(line, 10);
      add(line, one(Mailbox.title(k), 15, NAVY, false), 0, AUTO, 0, 1);
      Symbol check = add(line, new Symbol(this, "select", ACCENT), 34, 40);
      check.setSelected(chosen.contains(k));
      tap(
          line,
          () -> {
            if (!chosen.remove(k)) chosen.add(k);
            check.setSelected(chosen.contains(k));
            check.invalidate();
          });
    }
    block(
        p,
        action(
            "保存",
            true,
            () -> {
              pins.put(account, chosen);
              if (!demo)
                getSharedPreferences("favorites", MODE_PRIVATE)
                    .edit()
                    .putString("account." + account.hashCode(), TextUtils.join("\n", chosen))
                    .apply();
              dismiss();
              drawer();
            }),
        12);
  }

  LinearLayout drawerLine(
      LinearLayout parent, String glyphName, String label, boolean active, Runnable run) {
    LinearLayout line = add(parent, row(), FULL, 47, 1, 0);
    pad(line, 10, 0, 0);
    if (active) root.coat(line, 18, Glass.CHIP);
    add(line, new Symbol(this, glyphName, active ? ACCENT : SOFT), 23, 35);
    gap(line, 12);
    add(line, one(label, 15, active ? ACCENT : NAVY, active), 0, AUTO, 0, 1);
    tap(
        line,
        () -> {
          dismiss();
          run.run();
        });
    return line;
  }

  void folderEntry(LinearLayout parent, String k) {
    LinearLayout line =
        drawerLine(parent, icon(k), Mailbox.title(k), location.equals(k), () -> navigate(k));
    TextView badge = add(line, one("", 13, ACCENT, true), AUTO, AUTO);
    badges.put((badges.containsKey(k) ? "all:" : "") + k, badge);
    if (demo) {
      int n = 0;
      for (Mailbox.Item m : samples)
        if ((k.equals(m.folder) && (m.unread || k.equals(Mailbox.DRAFT) || k.equals(Mailbox.ARCH)))
            || (k.equals(Mailbox.STAR)
                && m.starred
                && (m.folder.equals(Mailbox.IN) || m.folder.equals(Mailbox.ARCH)))) n++;
      if (n > 0) badge.setText("" + n);
    } else if (k.equals(location)) {
      int n =
          (k.equals(Mailbox.DRAFT) || k.equals(Mailbox.ARCH) || k.equals(Mailbox.STAR))
              ? data.count
              : 0;
      if (n == 0) for (Mailbox.Item m : data.items) if (m.unread) n++;
      if (n > 0) badge.setText("" + n);
    }
  }

  TextView roundAccount(String label, boolean active) {
    TextView v = center(label, 18, active ? WHITE : NAVY, true);
    GradientDrawable g = new GradientDrawable();
    g.setShape(GradientDrawable.OVAL);
    g.setColor(active ? 0xff3575e8 : dark ? 0xff344666 : 0xffdfeaff);
    g.setStroke(d(1), active ? 0xff90ceff : HAIR);
    v.setBackground(g);
    return v;
  }

  void drawer() {
    if (busy || data == null || opened != null || editor != null) return;
    endSwipe();
    dismiss();
    hideKeys();
    shade = new FrameLayout(this);
    shade.setBackgroundColor(dark ? 0x98000815 : 0x52213963);
    shade.setOnClickListener(v -> dismiss());
    LinearLayout body = row();
    body.setGravity(Gravity.TOP);
    body.setClickable(true);
    root.coat(body, 25, Glass.PAPER);
    LinearLayout rail = column();
    pad(rail, 4, 11, 10);
    add(
        rail,
        tool(
            "inbox",
            "收件箱",
            () -> {
              dismiss();
              navigate(Mailbox.IN);
            }),
        43,
        43);
    for (String name : demo ? testBoxes.keySet() : clients.keySet()) {
      TextView button =
          add(
              rail,
              roundAccount(name.substring(0, 1).toUpperCase(Locale.ROOT), name.equals(account)),
              43,
              43,
              15,
              0);
      button.setContentDescription("切换至 " + name);
      tap(
          button,
          () -> {
            dismiss();
            switchTo(name);
          });
    }
    add(
        rail,
        tool(
            "plus",
            "添加账号",
            () -> {
              dismiss();
              addAccount();
            }),
        43,
        43,
        15,
        0);
    add(
        rail,
        tool(
            "user",
            "账号设置",
            () -> {
              dismiss();
              settings();
            }),
        43,
        43,
        18,
        0);
    add(
        rail,
        tool(
            "moon",
            "外观",
            () -> {
              dismiss();
              modes();
            }),
        43,
        43,
        10,
        0);
    add(body, scroll(rail), 62, FULL);
    add(body, new View(this), 1, FULL).setBackgroundColor(HAIR);
    LinearLayout section = column();
    pad(section, 10, 14, 22);
    add(body, scroll(section), 0, FULL, 0, 1);
    LinearLayout top = block(section, row(), 0);
    LinearLayout identity = add(top, column(), 0, AUTO, 0, 1);
    block(identity, one("hmail", 21, NAVY, true), 0);
    block(identity, one(account, 13, SOFT, false), 4);
    tap(
        identity,
        () -> {
          dismiss();
          settings();
        });
    add(top, quick("close", "关闭侧栏", this::dismiss), 38, 43);
    LinearLayout tools = block(section, row(), 12);
    add(tools, one("收藏夹", 14, SOFT, true), 0, AUTO, 0, 1);
    add(
        tools,
        quick(
            "compose",
            "编辑收藏夹",
            () -> {
              dismiss();
              editPins();
            }),
        40,
        42);
    badges.clear();
    for (String k : favorites()) folderEntry(section, k);
    for (String sender : senders())
      drawerLine(
          section,
          "user",
          sender,
          false,
          () -> {
            clearFilters();
            contactFilter = sender;
            applyFilter(true);
          });
    add(section, new View(this), FULL, 1, 12, 0).setBackgroundColor(HAIR);
    block(section, one("全部文件夹", 14, SOFT, true), 15);
    for (String k :
        new String[] {
          Mailbox.IN,
          Mailbox.STAR,
          Mailbox.ARCH,
          Mailbox.DRAFT,
          Mailbox.SENT,
          Mailbox.TRASH,
          Mailbox.JUNK
        }) folderEntry(section, k);
    drawerLine(section, "history", "最近阅读", false, this::recentList);
    LinearLayout dynamic = block(section, column(), 0);
    for (String k : customs) folderEntry(dynamic, k);
    drawerLine(section, "user", "账号与设置", false, this::settings);
    drawerLine(section, "mail", "使用说明", false, this::guide);
    int width =
        Math.min(
            d(405),
            Math.max(
                d(212), root.getWidth() - root.getPaddingLeft() - root.getPaddingRight() - d(34)));
    shade.addView(body, new FrameLayout.LayoutParams(width, FULL, Gravity.START));
    page.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
    if (Build.VERSION.SDK_INT >= 31) setBlur(true);
    root.addView(shade, new FrameLayout.LayoutParams(FULL, FULL));
    body.setTranslationX(-width);
    body.animate()
        .translationX(0)
        .setDuration(235)
        .setInterpolator(new android.view.animation.DecelerateInterpolator(1.6f))
        .start();
    if (!demo && !offline) drawerData(shade, dynamic);
  }

  void drawerData(FrameLayout panel, LinearLayout dynamic) {
    Mailbox b = box;
    for (String k :
        new String[] {
          "folders", Mailbox.IN, Mailbox.DRAFT, Mailbox.ARCH, Mailbox.JUNK, Mailbox.TRASH
        }) {
      worker.execute(
          () -> {
            if (shade != panel || busy) return;
            try {
              if ("folders".equals(k)) {
                List<String> keys = b.moreFolders();
                runOnUiThread(
                    () -> {
                      if (shade == panel) {
                        customs.clear();
                        customs.addAll(keys);
                        dynamic.removeAllViews();
                        for (String child : keys) folderEntry(dynamic, child);
                      }
                    });
              } else {
                int n = b.badge(k);
                runOnUiThread(
                    () -> {
                      if (shade == panel)
                        for (String name : new String[] {k, "all:" + k}) {
                          TextView v = badges.get(name);
                          if (v != null && n >= 0) v.setText(n == 0 ? "" : "" + n);
                        }
                    });
              }
            } catch (Exception ignored) {
            }
          });
    }
  }

  void toggle(Mailbox.Item m) {
    if (busy) return;
    hideKeys();
    endSwipe();
    if (!selected.remove(m)) selected.add(m);
    selectionState();
  }

  void leaveSelection() {
    if (busy) return;
    selected.clear();
    selectionState();
  }

  boolean hasUnread() {
    for (Mailbox.Item m : selected) if (m.unread) return true;
    return false;
  }

  void selectionState() {
    boolean active = !selected.isEmpty();
    normal.setVisibility(active ? View.GONE : View.VISIBLE);
    bulk.setVisibility(active ? View.VISIBLE : View.GONE);
    dock.setVisibility(active ? View.GONE : View.VISIBLE);
    floating.setVisibility(active || opened != null ? View.GONE : View.VISIBLE);
    countLabel.setText("" + selected.size());
    boolean all = active && selected.size() == visible.size();
    selectBox.setSelected(all);
    selectBox.invalidate();
    selectText.setText((all ? "取消全选" : "全选") + "   ·   当前列表 " + visible.size() + " 封");
    bulkRead.id = hasUnread() ? "read" : "newmail";
    bulkRead.setContentDescription(hasUnread() ? "标为已读" : "标为未读");
    bulkRead.invalidate();
    load.setEnabled(!active && data.count > limit);
    rows.notifyDataSetChanged();
  }

  void chooseFolder(Mailbox.Item m) {
    if (readonly()) return;
    if (!demo && customs.isEmpty()) {
      Mailbox b = box;
      task(
          b::moreFolders,
          n -> {
            customs.addAll(n);
            folderSheet(m);
          },
          e -> folderSheet(m));
    } else folderSheet(m);
  }

  void batchMenu() {
    if (busy) return;
    LinearLayout panel = menuSheet("已选 " + selected.size() + " 封");
    boolean pinSome = false;
    for (Mailbox.Item m : selected) if (!snapshot.pinned(m)) pinSome = true;
    boolean pin = pinSome;
    menuRow(
        panel,
        "history",
        pin ? "置顶所选" : "取消置顶",
        "本机",
        () -> {
          for (Mailbox.Item m : selected) if (pin != snapshot.pinned(m)) snapshot.toggle(m);
          leaveSelection();
          persist();
          applyFilter(false);
        });
    if (offline) return;
    menuRow(panel, "read", "标为已读", "", () -> batchFlag(false, true));
    menuRow(panel, "newmail", "标为未读", "", () -> batchFlag(false, false));
    menuRow(panel, "star", "添加星标", "", () -> batchFlag(true, true));
    menuRow(panel, "star", "取消星标", "", () -> batchFlag(true, false));
    menuRow(panel, "folder", "移动到文件夹", "", this::batchFolders);
    if (selected.size() == 1) {
      Mailbox.Item m = selected.iterator().next();
      menuRow(
          panel,
          "user",
          "按发件人筛选",
          "",
          () -> {
            leaveSelection();
            contactFilter = m.email;
            applyFilter(true);
          });
    }
  }

  void batchFolders() {
    if (!demo && customs.isEmpty()) {
      Mailbox b = box;
      task(
          b::moreFolders,
          n -> {
            customs.addAll(n);
            batchDest();
          },
          e -> batchDest());
    } else batchDest();
  }

  void batchDest() {
    LinearLayout p = menuSheet("移动所选邮件");
    ArrayList<String> dest =
        new ArrayList<>(Arrays.asList(Mailbox.IN, Mailbox.ARCH, Mailbox.JUNK, Mailbox.TRASH));
    dest.addAll(customs);
    for (String k : dest)
      if (!location.equals(k)) menuRow(p, icon(k), Mailbox.title(k), "", () -> batchMove(k));
  }

  void batchMove(String dest) {
    if (readonly()) return;
    if (busy) return;
    int count = 0;
    for (Mailbox.Item m : selected) if (!m.folder.equals(dest)) count++;
    if (count == 0) {
      if (dest.equals(Mailbox.ARCH)) {
        batchMove(Mailbox.IN);
        return;
      }
      toast("所选邮件已经在此文件夹中");
      return;
    }
    String text =
        dest.equals(Mailbox.TRASH) ? "这些邮件会移至已删除，保留期限由服务商决定。" : "只处理已选中的邮件。已经在目标文件夹内的邮件会跳过。";
    sheet(
        "移动 " + count + " 封到" + Mailbox.title(dest) + "？",
        text,
        "确认移动",
        () -> batch(dest, false, false));
  }

  void batchFlag(boolean star, boolean yes) {
    if (readonly()) return;
    batch(null, star, yes);
  }

  void batch(String dest, boolean star, boolean yes) {
    if (busy || selected.isEmpty()) return;
    ArrayList<Mailbox.Item> items = new ArrayList<>(selected);
    if (dest != null) items.removeIf(m -> m.folder.equals(dest));
    else items.removeIf(m -> (star ? m.starred : !m.unread) == yes);
    if (items.isEmpty()) {
      leaveSelection();
      return;
    }
    if (demo) {
      for (Mailbox.Item m : items) {
        if (dest != null) m.folder = dest;
        else if (star) m.starred = yes;
        else m.unread = !yes;
      }
      leaveSelection();
      demoPage();
      applyFilter(false);
      toast("已更新 " + items.size() + " 封示例邮件");
      return;
    }
    Mailbox b = box;
    selectText.setText("正在处理 " + items.size() + " 封…");
    Mailbox.Action action =
        dest != null
            ? Mailbox.Action.MOVE
            : star
                ? (yes ? Mailbox.Action.STAR : Mailbox.Action.UNSTAR)
                : (yes ? Mailbox.Action.READ : Mailbox.Action.UNREAD);
    task(
        () -> b.batch(items, action, dest),
        result -> {
          leaveSelection();
          if (dest != null) history().removeAll(items);
          if (localPage != null) {
            cancelResults();
            search.setText("");
          }
          refresh(false);
          if (result.failure == null) toast("已更新 " + result.completed + " 封邮件");
          else
            sheet(
                "操作已停止",
                "已确认完成 "
                    + result.completed
                    + " / "
                    + result.requested
                    + " 封。请先刷新核对。\n\n"
                    + problem(result.failure),
                "知道了",
                () -> {});
        },
        e -> {
          leaveSelection();
          toast(problem(e));
        });
  }

  void folderSheet(Mailbox.Item moving) {
    LinearLayout p = menuSheet(moving == null ? "邮箱文件夹" : "移动到");
    String[] keys = {
      Mailbox.IN, Mailbox.ARCH, Mailbox.SENT, Mailbox.DRAFT, Mailbox.JUNK, Mailbox.TRASH
    };
    String[] icons = {"inbox", "archive", "send", "compose", "mail", "trash"};
    for (int i = 0; i < keys.length; i++) {
      String key = keys[i];
      if (moving != null
          && (key.equals(moving.folder) || key.equals(Mailbox.DRAFT) || key.equals(Mailbox.SENT)))
        continue;
      menuRow(
          p,
          icons[i],
          Mailbox.title(key),
          moving == null && location.equals(key) ? "当前" : "",
          () -> {
            if (moving == null) navigate(key);
            else confirmMove(moving, key);
          });
    }
    if (!customs.isEmpty()) {
      block(p, text("自定义文件夹", 13, SOFT, true), 17);
      for (String k : customs)
        if (moving == null || !k.equals(moving.folder))
          menuRow(
              p,
              "folder",
              Mailbox.title(k),
              "",
              () -> {
                if (moving == null) navigate(k);
                else confirmMove(moving, k);
              });
    }
    if (moving == null) menuRow(p, "user", demo ? "预览设置" : "账号与外观", "", this::settings);
  }

  void manage(Mailbox.Item m) {
    if (busy) {
      toast("请等当前操作完成");
      return;
    }
    LinearLayout p = menuSheet("邮件操作");
    block(p, one(m.subject, 14, SOFT, false), 8);
    if (demo || (stored && Mailbox.school(account))) {
      menuRow(p,"history","转为科研待办","",()->researchTodo(m));
      String mid = HueSync.mid(m.messageId);
      if (mid != null) menuRow(p,"research","关联到课题","",()->research.linkMail(mid));
    }
    menuRow(
        p,
        "history",
        snapshot.pinned(m) ? "取消置顶" : "置顶邮件",
        "本机",
        () -> {
          snapshot.toggle(m);
          persist();
          applyFilter(false);
        });
    if (offline) return;
    menuRow(p, "star", m.starred ? "取消星标" : "添加星标", "", () -> mark(m, true, this::afterFlag));
    menuRow(p, "mail", m.unread ? "标为已读" : "标为未读", "", () -> mark(m, false, this::afterFlag));
    boolean returnToInbox =
        Mailbox.ARCH.equals(m.folder)
            || Mailbox.TRASH.equals(m.folder)
            || Mailbox.JUNK.equals(m.folder);
    menuRow(
        p,
        returnToInbox ? "inbox" : "archive",
        returnToInbox ? "移回收件箱" : "归档",
        "",
        () -> confirmMove(m, returnToInbox ? Mailbox.IN : Mailbox.ARCH));
    menuRow(p, "folder", "移动到文件夹", "", () -> chooseFolder(m));
    if (!m.email.isEmpty())
      menuRow(
          p,
          "user",
          senders().contains(m.email.toLowerCase(Locale.ROOT)) ? "取消收藏发件人" : "收藏发件人",
          stored && Mailbox.school(account) ? "本机加密" : "本次登录",
          () -> {
            String email=m.email.toLowerCase(Locale.ROOT);
            boolean add=!senders().contains(email);
            Runnable update=() -> {
              if (add) senders().add(email); else senders().remove(email);
              toast("发件人收藏已更新");
              scheduleResearch();
            };
            if (demo || !stored || !Mailbox.school(account)) update.run();
            else task(() -> research.access(s -> {s.favorite(email,add);return true;}),
                ok -> update.run(),e -> toast("发件人收藏未能保存"));
          });
    if (!Mailbox.TRASH.equals(m.folder))
      menuRow(p, "trash", "移至已删除", "", () -> confirmMove(m, Mailbox.TRASH));
  }

  void confirmMove(Mailbox.Item m, String dest) {
    if (readonly()) return;
    if (busy) return;
    boolean removal = dest.equals(Mailbox.TRASH);
    String label = Mailbox.title(dest);
    String what = removal ? "移至已删除？" : dest.equals(Mailbox.ARCH) ? "归档这封邮件？" : "移至“" + label + "”？";
    String detail =
        removal
            ? "邮件将移至邮箱的已删除文件夹，保留期限由服务商决定。"
            : dest.equals(Mailbox.ARCH) ? "这封邮件将从当前文件夹移至归档，稍后可以移回收件箱。" : "这封邮件将移动至“" + label + "”。";
    sheet(
        what,
        m.subject + "\n\n" + detail,
        removal ? "移至已删除" : dest.equals(Mailbox.ARCH) ? "确认归档" : "确认移动",
        () -> move(m, dest));
  }

  void move(Mailbox.Item m, String dest) {
    if (busy) return;
    if (demo) {
      m.folder = dest;
      if (opened != null) closeMessage();
      demoPage();
      applyFilter(false);
      toast("已移至" + Mailbox.title(dest));
      return;
    }
    Mailbox b = box;
    status("正在移动…");
    task(
        () -> {
          b.move(m, dest);
          return true;
        },
        done -> {
          if (opened != null) closeMessage();
          history().remove(m);
          if (localPage != null && localPage.items.removeIf(cached -> sameMessage(m, cached)))
            localPage.count--;
          data.items.remove(m);
          data.count = Math.max(0, data.count - 1);
          applyFilter(false);
          toast("已移至" + Mailbox.title(dest));
          refresh(false);
        },
        e -> {
          applyFilter(false);
          sheet(
              "未能确认移动结果",
              e instanceof Mailbox.Notice ? e.getMessage() : "请刷新原文件夹和目标文件夹，核对邮件位置后再操作。",
              "知道了",
              () -> {});
        });
  }

  boolean sameMessage(Mailbox.Item a, Mailbox.Item b) {
    return a.validity == b.validity && a.uid == b.uid && a.folder.equals(b.folder);
  }

  void afterFlag() {
    if (localPage != null) {
      for (Mailbox.Item cur : data.items)
        for (Mailbox.Item cached : localPage.items)
          if (sameMessage(cur, cached)) {
            cached.starred = cur.starred;
            cached.unread = cur.unread;
          }
      if (location.equals(Mailbox.STAR)) localPage.items.removeIf(a -> !a.starred);
    }
    if (demo) demoPage();
    else if (location.equals(Mailbox.STAR)) {
      int before = data.items.size();
      data.items.removeIf(m -> !m.starred);
      data.count -= before - data.items.size();
    }
    applyFilter(false);
    if (opened != null) updateMessageActions();
    persist();
  }

  void closeMessage() {
    opened = null;
    currentBody = null;
    detailFace = null;
    detailStar = null;
    markRead = null;
    page.removeViewAt(page.getChildCount() - 1);
    page.getChildAt(0).setVisibility(View.VISIBLE);
    acceptSync();
    applyFilter(false);
  }

  @Override
  void back() {
    if (editor != null) {
      editor.askClose();
      return;
    }
    if (opened != null) {
      if (busy) {
        toast("正在处理，请稍候");
        return;
      }
      closeMessage();
      if (reloadPending) {
        reloadPending = false;
        refresh(false);
      }
      return;
    }
    if (starting) {
      finish();
      return;
    }
    if (inResearch()) {
      leaveResearch();
      return;
    }
    if (data != null) {
      if (!selected.isEmpty()) {
        leaveSelection();
        return;
      }
      if (!category.isEmpty()) {
        clearFilters();
        return;
      }
      if (revealed != null) {
        endSwipe();
        return;
      }
      if (starOnly || !contactFilter.isEmpty()) {
        clearFilters();
        return;
      }
      if (busy) {
        toast("正在处理，请稍候");
        return;
      }
      if (!query.isEmpty()) search.setText("");
      else if (unreadOnly) {
        unreadOnly = false;
        applyFilter(true);
      } else if (!Mailbox.IN.equals(location)) navigate(Mailbox.IN);
      else if (demo) logout();
      else moveTaskToBack(true);
    } else if (busy) cancelLogin();
    else finish();
  }

  @Override
  protected void onDestroy() {
    if (pageSlide != null) pageSlide.stop();
    disconnect();
    worker.shutdown();
    super.onDestroy();
  }

  static final class Watch implements TextWatcher {
    final Consumer<String> change;

    Watch(Consumer<String> callback) {
      change = callback;
    }

    public void beforeTextChanged(CharSequence s, int st, int n, int m) {}

    public void onTextChanged(CharSequence s, int start, int before, int count) {
      change.accept(s.toString());
    }

    public void afterTextChanged(Editable s) {}
  }

  void startDemo() {
    demo = true;
    account = "预览 · 校园";
    data = new Mailbox.Page();
    String[][] examples = {
      {
        "图书馆",
        "预约的图书可以取了",
        "library",
        "你好，\n\n你预约的《计算机网络》已到馆。请在三天内带校园卡到一楼服务台取书。\n\n开放时间为 8:30 至 21:00。祝阅读愉快！"
      },
      {"陈老师", "周五组会 · 讨论提纲", "chen", "大家好，\n\n本周五下午三点在实验室开组会。请各准备一张图，介绍本周的实验结果和想继续追的问题。\n\n周五见。"},
      {"计算机协会", "算法分享会报名成功", "club", "你已报名本周的算法分享会。\n\n活动从图搜索开始，现场会有配对练习，请带上电脑。"},
      {"林悦", "关于上次的实验记录", "lin", "上次的数据我又核对了一遍，三个字段的单位已经统一。明早一起看一下结果吧。"},
      {"教务处", "选课时间提醒", "teaching", "请在本轮选课开放后确认课程安排。注意查看课程时间与上课地点。"},
      {"校摄影社", "征集校园里的冬日光影", "photo", "本期摄影展以冬日为主题，欢迎分享你的校园照片。"},
      {"校园服务", "登录验证码", "verify", "本次登录验证码为 031842，请勿转发。"},
      {"体育中心", "羽毛球场地预约确认", "sports", "已为你保留明天下午的场地，记得带球拍。"},
      {"校园驿站", "包裹到站提醒", "parcel", "你的快递已到达北区驿站，请在营业时间内取件。"},
      {"学生服务中心", "自习室开放安排", "study", "周末自习室正常开放，请在离开时带走随身物品。"}
    };
    for (int i = 0; i < examples.length; i++) {
      String[] r = examples[i];
      Mailbox.Item a = new Mailbox.Item();
      a.sender = r[0];
      a.subject = r[1];
      a.email = r[2] + "@example.org";
      a.sample = r[3] + "\n\n（预览模式下的示例邮件）";
      a.uid = i + 1;
      a.unread = i < 2 || i == 4;
      a.starred = i == 1 || i == 5;
      a.when = System.currentTimeMillis() - 60000L * (i * i * 43 + 8);
      a.snippet = Mailbox.snippet(r[3].replace("你好，", "").replace("大家好，", ""));
      a.reply = a.email;
      a.to = "demo@example.org";
      if (i == 1) a.cc = "group@example.org";
      if (i == 7) a.folder = Mailbox.ARCH;
      samples.add(a);
    }
    testBoxes.put(account, new ArrayList<>(samples));
    sessionFor(account, new MailSnapshot());
    ArrayList<Mailbox.Item> alt = new ArrayList<>();
    Mailbox.Item a = new Mailbox.Item();
    a.uid = 50;
    a.sender = "学习小组";
    a.email = "group@example.org";
    a.unread = true;
    a.subject = "新一周计划";
    a.when = System.currentTimeMillis();
    a.snippet = a.sample = "请查收下周的讨论计划。";
    alt.add(a);
    testBoxes.put("示例 · 小组", alt);
    demoPage();
    inbox();
  }

  void demoPage() {
    data = new Mailbox.Page();
    for (Mailbox.Item m : samples) {
      if (location.equals(Mailbox.STAR)
          ? m.starred && (Mailbox.IN.equals(m.folder) || Mailbox.ARCH.equals(m.folder))
          : location.equals(m.folder)) data.items.add(m);
    }
    data.count = data.items.size();
  }

  LiquidDock dock;
  final String[] tabKeys = {Mailbox.IN, Mailbox.STAR, Mailbox.ARCH};
  private String openingFolder;
  private int displayedTab = -1;
  private Spring pageSlide;

  int requestedTab(){
    if (inResearch()) return tabKeys.length;
    String target=openingFolder!=null?openingFolder:location;
    for(int i=0;i<tabKeys.length;i++) if(tabKeys[i].equals(target))return i;
    return -1;
  }

  void navigate(String key) {
    if (inResearch()) {
      leaveResearch();
      if (key.equals(location)) return;
    }
    if (busy) {
      // Only coalesce folder changes. Never replace a send, a flag write or another account's work.
      if (openingFolder != null) {
        openingFolder=key;
        dock.select(requestedTab());
        status("正在打开"+Mailbox.title(key)+"…");
      }
      return;
    }
    endSwipe();
    if (key.equals(location)) {
      clearFilters();
      return;
    }
    if (readonly()) return;
    if (demo) {
      location = key;
      demoPage();
      enterFolder();
      return;
    }
    Mailbox b = box;
    openingFolder=key;
    dock.select(requestedTab());
    status("正在打开" + Mailbox.title(key) + "…");
    task(
        () -> b.list(key, Mailbox.PAGE),
        p -> {
          if (superseded(key)) return;
          data = p;
          location = key;
          enterFolder();
          persist();
        },
        e -> {
          if (superseded(key)) return;
          dock.select(requestedTab());
          applyFilter(false);
          sheet("无法打开文件夹", problem(e), "知道了", () -> {});
        });
  }

  private boolean superseded(String completed) {
    String wanted=openingFolder;
    openingFolder=null;
    if(wanted==null || wanted.equals(completed)) return false;
    if(wanted.equals(location)){
      dock.select(requestedTab());
      applyFilter(false);
    } else navigate(wanted);
    return true;
  }

  private void moveList(int direction) {
    if(pageSlide!=null)pageSlide.stop();
    final ListView body=list;
    final TextView heading=title;
    pageSlide = new Spring(455,.82f,.001f,t->{
      body.setTranslationX(direction*d(42)*t);
      body.setTranslationY(direction==0?d(5)*t:0);
      body.setAlpha(1-.37f*Math.min(1,Math.abs(t)));
      heading.setTranslationX(direction*d(12)*t);
    });
    if (!android.animation.ValueAnimator.areAnimatorsEnabled() || !root.motion){
      pageSlide.snap(0);
      return;
    }
    pageSlide.snap(1);
    pageSlide.to(0,true);
  }

  void enterFolder() {
    leaveResearch();
    category = "";
    serverQuery = "";
    localPage = null;
    endSwipe();
    hideKeys();
    search.clearFocus();
    starOnly = false;
    contactFilter = "";
    unreadOnly = false;
    query = "";
    limit = Mailbox.PAGE;
    title.setText(Mailbox.title(location));
    int destination=requestedTab();
    int direction=displayedTab<0 || destination<0 ? 0 : Integer.compare(destination,displayedTab);
    displayedTab=destination;
    dock.select(displayedTab);
    search.setText("");
    applyFilter(true);
    moveList(direction);
  }

  void status(String note) {
    if (headerCount != null) headerCount.setText(note);
  }

  @Override
  void paletteChanged() {
    if(dock!=null)dock.palette();
    if (data != null && list != null) {
      applyFilter(false);
      if (opened != null) avatar(detailFace, opened);
      if (!selected.isEmpty()) selectionState();
    }
  }

  final LinkedHashSet<Mailbox.Item> selected = new LinkedHashSet<>();
  LinearLayout toolbar, normal, bulk, boxline, floating, contentList;
  TextView countLabel, selectText, writeLabel;
  Symbol selectBox, bulkRead, markRead;
  boolean starOnly;
  Cell revealed;
  String contactFilter = "";

  void endSwipe() {
    if (revealed != null) revealed.shut();
  }

  void clearFilters() {
    category = "";
    unreadOnly = false;
    starOnly = false;
    contactFilter = "";
    query = "";
    search.setText("");
    applyFilter(true);
  }

  void filters() {
    LinearLayout panel = menuSheet("筛选邮件");
    menuRow(
        panel,
        "inbox",
        "全部邮件",
        !unreadOnly && !starOnly && contactFilter.isEmpty() ? "当前" : "",
        this::clearFilters);
    menuRow(
        panel,
        "newmail",
        "只看未读",
        unreadOnly ? "已开启" : "",
        () -> {
          unreadOnly = !unreadOnly;
          applyFilter(true);
        });
    menuRow(
        panel,
        "star",
        "只看星标",
        starOnly ? "已开启" : "",
        () -> {
          starOnly = !starOnly;
          applyFilter(true);
        });
    if (!contactFilter.isEmpty())
      menuRow(
          panel,
          "user",
          "取消联系人筛选",
          "",
          () -> {
            contactFilter = "";
            applyFilter(true);
          });
    for (String kind : new String[] {MailRules.SCHOOL, MailRules.DELIVERY, MailRules.CODE, "置顶"}) {
      int n = 0;
      for (Mailbox.Item m : data.items)
        if (kind.equals("置顶") ? snapshot.pinned(m) : kind.equals(MailRules.category(m))) n++;
      menuRow(
          panel,
          "filter",
          kind,
          category.equals(kind) ? "已选" : n + " 封",
          () -> {
            category = category.equals(kind) ? "" : kind;
            applyFilter(true);
          });
    }
    menuRow(panel, "folder", "切换文件夹", "", this::drawer);
  }

  void inbox() {
    loadSenders();
    scheduleResearch();
    root.reading = true;
    FrameLayout stage = new FrameLayout(this);
    LinearLayout pane = column();
    pad(pane, 10, 8, 8);
    stage.addView(pane, new FrameLayout.LayoutParams(FULL, FULL));
    normal = block(pane, column(), 0);
    LinearLayout header = block(normal, row(), 0);
    Symbol hamburger = add(header, glyph("menu"), 43, 50);
    hamburger.setContentDescription("打开侧栏");
    tap(hamburger, this::drawer);
    gap(header, 4);
    LinearLayout bar = add(header, row(), 0, 50, 0, 1);
    bar.setPadding(d(15), 0, d(4), 0);
    root.coat(bar, 26, Glass.CHIP);
    add(bar, glyph("search"), 21, 42);
    gap(bar, 7);
    search = add(bar, field("搜索邮件", InputType.TYPE_CLASS_TEXT), 0, 48, 0, 1);
    search.setTextSize(15);
    search.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
    search.setOnEditorActionListener(
        (v, id, e) -> {
          hideKeys();
          if (!demo && !busy) searchServer();
          return true;
        });
    Symbol filter = add(bar, glyph("filter"), 40, 46);
    filter.setContentDescription("筛选邮件");
    tap(
        filter,
        () -> {
          if (search.length() > 0) search.setText("");
          else filters();
        });
    search.addTextChangedListener(
        new Watch(
            q -> {
              cancelResults();
              query = q;
              filter.id = q.isEmpty() ? "filter" : "close";
              filter.setContentDescription(q.isEmpty() ? "筛选邮件" : "清空搜索");
              filter.invalidate();
              applyFilter(true);
            }));
    gap(header, 8);
    ImageView profile = add(header, new ImageView(this), 44, 44);
    profile.setImageResource(R.drawable.hue_mark);
    profile.setPadding(d(4), d(4), d(4), d(4));
    root.coat(profile, 22, Glass.LIGHT);
    profile.setContentDescription("账号与设置");
    tap(profile, this::settings);
    LinearLayout line = add(normal, row(), FULL, 50, 3, 0);
    line.setPadding(d(9), 0, 0, 0);
    title = add(line, one(Mailbox.title(location), 18, NAVY, true), AUTO, AUTO);
    title.setMaxWidth(d(125));
    tap(title, this::drawer);
    gap(line, 9);
    headerCount = add(line, one("", 12, SOFT, false), 0, AUTO, 0, 1);
    tap(
        headerCount,
        () -> {
          if (!contactFilter.isEmpty() || starOnly || !category.isEmpty()) clearFilters();
          else {
            unreadOnly = !unreadOnly;
            applyFilter(true);
          }
        });
    Symbol modeIcon = add(line, appearance(), 42, 43);
    modeIcon.setBackground(null);
    refreshButton = add(line, tool("refresh", "刷新", () -> refresh(false)), 42, 43);
    refreshButton.setBackground(null);
    bulk = block(pane, column(), 0);
    bulk.setVisibility(View.GONE);
    toolbar = add(bulk, row(), FULL, 50);
    add(toolbar, quick("back", "退出多选", this::leaveSelection), 44, 48);
    countLabel = add(toolbar, one("", 20, NAVY, true), 0, AUTO, 0, 1);
    countLabel.setPadding(d(10), 0, 0, 0);
    add(toolbar, quick("archive", "归档", () -> batchMove(Mailbox.ARCH)), 47, 48);
    add(toolbar, quick("trash", "移至已删除", () -> batchMove(Mailbox.TRASH)), 47, 48);
    bulkRead = add(toolbar, quick("newmail", "标为未读", () -> batchFlag(false, hasUnread())), 47, 48);
    add(toolbar, quick("dots", "更多操作", this::batchMenu), 47, 48);
    boxline = add(bulk, row(), FULL, 50, 3, 0);
    selectBox = add(boxline, glyph("select"), 46, 46);
    gap(boxline, 5);
    selectText = add(boxline, one("", 14, SOFT, false), 0, AUTO, 0, 1);
    tap(
        boxline,
        () -> {
          if (busy) return;
          if (selected.size() == visible.size()) {
            leaveSelection();
            return;
          }
          selected.addAll(visible);
          selectionState();
        });
    contentList = add(pane, column(), FULL, 0, 0, 1);
    root.coat(contentList, 23, Glass.LIST);
    pad(contentList, 2, 4, 4);
    list = add(contentList, new ListView(this), FULL, 0, 0, 1);
    list.setDivider(null);
    list.setVerticalScrollBarEnabled(false);
    list.setCacheColorHint(Color.TRANSPARENT);
    list.setSelector(new android.graphics.drawable.ColorDrawable(Color.TRANSPARENT));
    list.setItemsCanFocus(false);
    list.setFocusable(false);
    LinearLayout foot = column();
    load = block(foot, center("", 13, SOFT, false), 0);
    load.setMinHeight(d(56));
    tap(load, () -> refresh(true));
    add(foot, new Space(this), FULL, 65);
    list.addFooterView(foot, null, false);
    list.setAdapter(rows);
    research = add(pane, new ResearchPanel(this), FULL, 0, 0, 1);
    dock = add(pane, new LiquidDock(this), width(392,18),62,8,0);
    displayedTab=requestedTab();
    dock.select(displayedTab);
    floating = row();
    floating.setGravity(Gravity.CENTER);
    pad(floating, 16, 0, 0);
    root.coat(floating, 20, Glass.BLUE);
    add(floating, new Symbol(this, "compose", WHITE), 23, 26);
    writeLabel = add(floating, center("写邮件", 15, WHITE, true), AUTO, AUTO);
    writeLabel.setPadding(d(10), 0, 0, 0);
    floating.setContentDescription("写邮件");
    tap(floating, () -> compose(new Mailbox.Outgoing(), "写邮件"));
    FrameLayout.LayoutParams fab =
        new FrameLayout.LayoutParams(AUTO, d(53), Gravity.BOTTOM | Gravity.END);
    fab.bottomMargin = d(92);
    fab.setMarginEnd(d(22));
    stage.addView(floating, fab);
    list.setOnScrollListener(
        new AbsListView.OnScrollListener() {
          public void onScrollStateChanged(AbsListView v, int state) {
            if (state != SCROLL_STATE_IDLE) endSwipe();
          }

          public void onScroll(AbsListView v, int pos, int current, int total) {
            if (v != list) return;
            writeLabel.setVisibility(pos == 0 ? View.VISIBLE : View.GONE);
          }
        });
    pane.setFocusableInTouchMode(true);
    show(stage);
    pane.requestFocus();
    applyFilter(true);
  }

  Symbol quick(String id, String description, Runnable action) {
    Symbol icon = new Symbol(this, id, NAVY);
    icon.setContentDescription(description);
    tap(icon, action);
    return icon;
  }

  String serverQuery = "";
  Mailbox.Page localPage;
  int localLimit = Mailbox.PAGE;

  void cancelResults() {
    if (localPage != null) {
      data = localPage;
      limit = localLimit;
    }
    localPage = null;
    serverQuery = "";
  }

  void searchServer() {
    String keywords = query.trim();
    if (keywords.isEmpty() || busy || demo || readonly()) return;
    String key = location;
    Mailbox b = box;
    status("正在搜索…");
    task(
        () -> b.search(key, keywords, Mailbox.PAGE),
        page -> {
          if (!query.trim().equals(keywords)) {
            applyFilter(false);
            return;
          }
          if (localPage == null) {
            localPage = data;
            localLimit = limit;
          }
          data = page;
          limit = Mailbox.PAGE;
          serverQuery = keywords;
          applyFilter(true);
        },
        e -> {
          applyFilter(false);
          toast("服务器搜索失败，保留已加载的匹配结果");
        });
  }

  void refresh(boolean more) {
    if (offline) {
      syncCached();
      return;
    }
    if (busy) return;
    endSwipe();
    if (demo) {
      demoPage();
      applyFilter(false);
      toast("示例邮件已刷新");
      return;
    }
    int next = more ? limit + Mailbox.PAGE : limit;
    int offset = list.getFirstVisiblePosition(),
        top = list.getChildCount() == 0 ? 0 : list.getChildAt(0).getTop();
    status("正在同步…");
    Mailbox b = box;
    String key = location;
    refreshButton.animate().rotationBy(360).setDuration(510).start();
    String remote = serverQuery;
    task(
        () -> b.search(key, remote, next),
        p -> {
          if (!serverQuery.equals(remote)) {
            applyFilter(false);
            return;
          }
          data = p;
          limit = next;
          applyFilter(!more);
          persist();
          if (more) list.setSelectionFromTop(offset, top);
          else scheduleResearch();
        },
        e -> {
          applyFilter(false);
          sheet("无法同步", problem(e), "重试", () -> refresh(more));
        });
  }

  void applyFilter(boolean reset) {
    if (data == null || list == null) return;
    endSwipe();
    visible.clear();
    int newCount = 0;
    String q = query.toLowerCase(Locale.ROOT).trim();
    for (Mailbox.Item m : data.items) {
      if (m.unread) newCount++;
      if (!category.isEmpty()
          && !(category.equals("置顶") ? snapshot.pinned(m) : category.equals(MailRules.category(m))))
        continue;
      if (unreadOnly && !m.unread
          || starOnly && !m.starred
          || !contactFilter.isEmpty() && !m.email.equalsIgnoreCase(contactFilter)) continue;
      if (serverQuery.isEmpty()
          && !q.isEmpty()
          && !(m.sender + " " + m.email + " " + m.to + " " + m.subject + " " + m.snippet)
              .toLowerCase(Locale.ROOT)
              .contains(q)) continue;
      visible.add(m);
    }
    visible.sort((x, y) -> Boolean.compare(snapshot.pinned(y), snapshot.pinned(x)));
    boolean filtering =
        !category.isEmpty() || starOnly || unreadOnly || !q.isEmpty() || !contactFilter.isEmpty();
    status(
        (offline
                ? (syncing ? "同步中 · " : "离线 · ")
                : demo ? "预览 · " : serverQuery.isEmpty() ? "" : "服务器 · ")
            + (filtering
                ? (!category.isEmpty()
                        ? category + " "
                        : unreadOnly ? "未读 " : starOnly ? "星标 " : "匹配 ")
                    + visible.size()
                    + " 封"
                : newCount + " 封未读" + (data.count > limit ? " · 已载入" : "")));
    boolean more = data.count > limit;
    load.setEnabled(more);
    load.setTextColor(more ? ACCENT : SOFT);
    String empty =
        !category.isEmpty() || starOnly || !contactFilter.isEmpty()
            ? "没有符合条件的邮件"
            : unreadOnly
                ? "没有未读邮件"
                : location.equals(Mailbox.ARCH)
                    ? "暂无归档邮件"
                    : location.equals(Mailbox.STAR) ? "点邮件右侧的星标，即可在这里查看" : "文件夹还是空的";
    load.setText(
        more
            ? (visible.isEmpty() ? "暂无匹配，继续加载" : "加载更早的邮件")
            : visible.isEmpty()
                ? (q.isEmpty() ? empty : "没有符合条件的邮件")
                : ("共 " + visible.size() + " 封邮件"));
    rows.notifyDataSetChanged();
    if (reset) list.setSelection(0);
  }

  String date(long time, boolean full) {
    if (time <= 0) return "";
    Calendar day = Calendar.getInstance(), now = Calendar.getInstance();
    day.setTimeInMillis(time);
    boolean today =
        now.get(Calendar.YEAR) == day.get(Calendar.YEAR)
            && now.get(Calendar.DAY_OF_YEAR) == day.get(Calendar.DAY_OF_YEAR);
    return new SimpleDateFormat(
            full ? "yyyy 年 M 月 d 日  HH:mm" : (today ? "HH:mm" : "M/d"), Locale.CHINA)
        .format(new Date(time));
  }

  String who(Mailbox.Item m) {
    if (Mailbox.SENT.equals(m.folder) || Mailbox.DRAFT.equals(m.folder))
      return m.to.isEmpty() ? "未填收件人" : m.to;
    return m.sender.isEmpty() ? "未知发件人" : m.sender;
  }

  void avatar(TextView v, Mailbox.Item a) {
    String name = who(a);
    int k = Math.floorMod(name.hashCode(), 6);
    int[] base = {0x4491ff, 0x8060ee, 0x199f93, 0xe57650, 0xcc5c99, 0x4770d9};
    int[] ink = {0xff124faa, 0xff5d37b5, 0xff09655e, 0xff98401e, 0xff982d65, 0xff234ea7};
    GradientDrawable fill =
        new GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            new int[] {
              (dark ? 0x6c000000 : 0x38000000) | base[k], (dark ? 0x30000000 : 0x19000000) | base[k]
            });
    fill.setShape(GradientDrawable.OVAL);
    fill.setStroke(1, dark ? 0x48ffffff : 0xaaffffff);
    v.setBackground(fill);
    v.setTextColor(dark ? 0xfff8faff : ink[k]);
    v.setText(name.substring(0, name.offsetByCodePoints(0, 1)).toUpperCase(Locale.ROOT));
    v.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
  }

  final class Cell {
    final FrameLayout view = new FrameLayout(MailActivity.this);
    final LinearLayout card = column(), rail = row();
    final TextView face, name, topic, time, snippet;
    final Symbol star;
    final View dot, divider;
    final Press pressure;
    Mailbox.Item item;
    float startX, startY, base;
    boolean horizontal, vertical, cancelClick, held;
    int side;

    Cell() {
      view.setTag(this);
      view.addView(rail, new FrameLayout.LayoutParams(d(180), FULL));
      rail.setVisibility(View.GONE);
      view.addView(card, new FrameLayout.LayoutParams(FULL, AUTO));
      LinearLayout line = block(card, row(), 0);
      line.setPadding(d(11), d(10), d(2), d(10));
      line.setMinimumHeight(d(90));
      face = add(line, center("", 17, NAVY, true), 40, 40);
      gap(line, 11);
      tap(face, () -> toggle(item));
      face.setFocusable(false);
      LinearLayout main = add(line, column(), 0, AUTO, 0, 1);
      name = block(main, one("", 16, NAVY, true), 0);
      topic = block(main, one("", 14, NAVY, false), 4);
      snippet = block(main, one("", 13, SOFT, false), 3);
      gap(line, 3);
      LinearLayout end = add(line, column(), 58, AUTO);
      end.setGravity(Gravity.END);
      LinearLayout stamp = block(end, row(), 0);
      stamp.setGravity(Gravity.CENTER_VERTICAL | Gravity.END);
      time = add(stamp, one("", 12, SOFT, false), 0, AUTO, 0, 1);
      time.setGravity(Gravity.END);
      gap(stamp, 4);
      dot = add(stamp, new View(MailActivity.this), 6, 6);
      gap(stamp, 6);
      star = add(end, glyph("star"), 46, 43, 2, 0);
      tap(
          star,
          () -> {
            if (!selected.isEmpty()) toggle(item);
            else if (closeRevealed()) return;
            else mark(item, true, MailActivity.this::afterFlag);
          });
      star.setFocusable(false);
      divider = block(card, new View(MailActivity.this), 0);
      LinearLayout.LayoutParams lp = (LinearLayout.LayoutParams) divider.getLayoutParams();
      lp.height = 1;
      lp.gravity = Gravity.START;
      lp.leftMargin = d(62);
      lp.rightMargin = d(12);
      pressure = new Press(card, true);
      card.setOnTouchListener(this::handle);
      card.setOnClickListener(
          x -> {
            if (busy || cancelClick || held || closeRevealed()) return;
            if (selected.isEmpty()) read(item);
            else toggle(item);
          });
      card.setOnLongClickListener(
          x -> {
            if (!busy && !horizontal && !vertical) {
              held = true;
              endSwipe();
              toggle(item);
            }
            return true;
          });
      card.setFocusable(false);
    }

    boolean closeRevealed() {
      if (revealed == null) return false;
      endSwipe();
      return true;
    }

    void shut() {
      if (revealed == this) revealed = null;
      horizontal = false;
      side = 0;
      card.animate().cancel();
      card.setTranslationX(0);
      rail.setVisibility(View.GONE);
    }

    void option(String icon, String label, int color, Runnable action) {
      LinearLayout choice = add(rail, column(), 60, FULL);
      choice.setGravity(Gravity.CENTER);
      choice.setBackgroundColor(color);
      add(choice, new Symbol(MailActivity.this, icon, WHITE), 24, 24);
      add(choice, center(label, 12, WHITE, true), FULL, AUTO, 5, 0);
      tap(
          choice,
          () -> {
            shut();
            if (!busy) action.run();
          });
    }

    void reveal(int direction) {
      side = direction;
      rail.removeAllViews();
      FrameLayout.LayoutParams p = (FrameLayout.LayoutParams) rail.getLayoutParams();
      p.gravity = side > 0 ? Gravity.START : Gravity.END;
      rail.setLayoutParams(p);
      rail.setVisibility(View.VISIBLE);
      if (side > 0) {
        option(
            item.unread ? "read" : "newmail",
            item.unread ? "已读" : "未读",
            0xff2373ca,
            () -> mark(item, false, MailActivity.this::afterFlag));
        option(
            "star",
            item.starred ? "取消星标" : "星标",
            0xffa5650e,
            () -> mark(item, true, MailActivity.this::afterFlag));
        option("folder", "移动", 0xff6059bd, () -> chooseFolder(item));
      } else {
        boolean restore =
            Arrays.asList(Mailbox.ARCH, Mailbox.TRASH, Mailbox.JUNK).contains(item.folder);
        option(
            restore ? "inbox" : "archive",
            restore ? "移回" : "归档",
            0xff0d827e,
            () -> confirmMove(item, restore ? Mailbox.IN : Mailbox.ARCH));
        option("dots", "更多", 0xff53698d, () -> manage(item));
        if (Mailbox.TRASH.equals(item.folder))
          option("folder", "移动", 0xff6059bd, () -> chooseFolder(item));
        else option("trash", "删除", 0xffc53b52, () -> confirmMove(item, Mailbox.TRASH));
      }
    }

    void drag(float delta) {
      int span = d(180),
          amount = Math.min(span, Math.round(Math.abs(delta))),
          direction = delta >= 0 ? 1 : -1;
      if (side != direction) reveal(direction);
      card.setTranslationX(direction * amount);
      rail.setClipBounds(
          new Rect(side > 0 ? 0 : span - amount, 0, side > 0 ? amount : span, view.getHeight()));
    }

    boolean handle(View v, MotionEvent e) {
      int type = e.getActionMasked();
      if (type == MotionEvent.ACTION_DOWN) {
        if (revealed != null && revealed != this) endSwipe();
        cancelClick = held = horizontal = vertical = false;
        startX = e.getRawX();
        startY = e.getRawY();
        base = v.getTranslationX();
        pressure.onTouch(v, e);
        return false;
      }
      if (type == MotionEvent.ACTION_MOVE && !vertical && !held && !busy && selected.isEmpty()) {
        float dx = e.getRawX() - startX, dy = e.getRawY() - startY;
        if (!horizontal && Math.abs(dy) > d(7) && Math.abs(dy) > Math.abs(dx)) vertical = true;
        if (!horizontal && !vertical && Math.abs(dx) > d(8) && Math.abs(dx) > Math.abs(dy) * 1.2f) {
          horizontal = cancelClick = true;
          v.cancelLongPress();
          v.setPressed(false);
          pressure.reset();
          v.getParent().requestDisallowInterceptTouchEvent(true);
          revealed = this;
        }
        if (horizontal) {
          drag(base + dx);
          return true;
        }
      }
      if (horizontal && (type == MotionEvent.ACTION_UP || type == MotionEvent.ACTION_CANCEL)) {
        v.getParent().requestDisallowInterceptTouchEvent(false);
        horizontal = false;
        float from = v.getTranslationX();
        if (type == MotionEvent.ACTION_CANCEL || Math.abs(from) < d(base == 0 ? 44 : 138)) shut();
        else {
          drag(side * d(180));
          float target = v.getTranslationX();
          v.setTranslationX(from);
          v.animate()
              .translationX(target)
              .setDuration(158)
              .setInterpolator(new android.view.animation.DecelerateInterpolator())
              .start();
          tactile.tick(v,true);
        }
        return true;
      }
      return pressure.onTouch(v, e);
    }

    void bind(Mailbox.Item m) {
      if (item != m) {
        shut();
        pressure.reset();
      }
      item = m;
      boolean picked = selected.contains(m);
      name.setText((snapshot.pinned(m) ? "置顶 · " : "") + who(m));
      name.setTextColor(NAVY);
      Typeface weight = Typeface.create("sans-serif", m.unread ? Typeface.BOLD : Typeface.NORMAL);
      name.setTypeface(weight);
      topic.setTypeface(weight);
      topic.setText(m.subject);
      topic.setTextColor(NAVY);
      String label = MailRules.category(m);
      snippet.setText(
          (label.isEmpty() ? "" : label + " · ")
              + (!m.snippet.isEmpty() ? m.snippet : !m.email.isEmpty() ? m.email : "暂无文字摘要"));
      snippet.setTextColor(SOFT);
      time.setText(date(m.when, false));
      time.setTextColor(m.unread ? ACCENT : SOFT);
      avatar(face, m);
      face.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
      face.setContentDescription((picked ? "取消选择" : "选择") + who(m));
      if (picked) {
        GradientDrawable circle = new GradientDrawable();
        circle.setShape(GradientDrawable.OVAL);
        circle.setColor(dark ? 0xffb5d2ff : 0xff3476ec);
        face.setBackground(circle);
        face.setTextColor(dark ? 0xff152951 : WHITE);
        face.setText("✓");
        GradientDrawable sel = new GradientDrawable();
        sel.setCornerRadius(d(20));
        sel.setColor(dark ? 0xa03a5376 : 0x773f96ff);
        card.setBackground(sel);
      } else card.setBackground(null);
      GradientDrawable pin = new GradientDrawable();
      pin.setShape(GradientDrawable.OVAL);
      pin.setColor(dark ? 0xffb5d2ff : 0xff3786ff);
      dot.setBackground(pin);
      dot.setVisibility(m.unread ? View.VISIBLE : View.GONE);
      star.setContentDescription((m.starred ? "取消星标，" : "添加星标，") + m.subject);
      star.ink = dark ? 0xff91a5c3 : 0xff8395b6;
      star.setSelected(m.starred);
      star.invalidate();
      divider.setBackgroundColor(HAIR);
      name.setContentDescription((m.unread ? "未读，" : "") + who(m));
    }
  }

  final class Rows extends BaseAdapter {
    public int getCount() {
      return visible.size();
    }

    public Mailbox.Item getItem(int i) {
      return visible.get(i);
    }

    public long getItemId(int i) {
      return i;
    }

    public View getView(int i, View old, ViewGroup parent) {
      Cell c = old == null ? new Cell() : (Cell) old.getTag();
      c.bind(getItem(i));
      return c.view;
    }
  }

  Symbol detailStar;
  TextView detailFace;

  void updateMessageActions() {
    markRead.id = opened.unread ? "read" : "newmail";
    markRead.setContentDescription(opened.unread ? "标为已读" : "标为未读");
    markRead.invalidate();
    detailStar.setSelected(opened.starred);
    detailStar.invalidate();
    detailStar.setContentDescription(opened.starred ? "取消星标" : "添加星标");
  }

  void push(LinearLayout pane) {
    hideKeys();
    page.getChildAt(page.getChildCount() - 1).setVisibility(View.GONE);
    page.addView(pane, new FrameLayout.LayoutParams(FULL, FULL));
    rise(pane, 18);
  }

  void shortcut(LinearLayout bar, String icon, String label, Runnable command) {
    LinearLayout item = add(bar, column(), 0, FULL, 0, 1);
    item.setGravity(Gravity.CENTER);
    add(item, new Symbol(this, icon, ACCENT), 24, 24);
    add(item, center(label, 12, NAVY, false), FULL, AUTO, 3, 0);
    tap(item, command);
  }

  void read(Mailbox.Item m) {
    if (opened != null || editor != null || busy) return;
    opened = m;
    currentBody = null;
    LinearLayout pane = column();
    pad(pane, 14, 9, 10);
    LinearLayout head = block(pane, row(), 0);
    add(head, tool("back", "返回邮件列表", this::back), 44, 44);
    gap(head, 13);
    add(head, one(demo ? "示例邮件" : Mailbox.title(m.folder), 17, NAVY, true), 0, AUTO, 0, 1);
    add(head, appearance(), 44, 44);
    gap(head, 8);
    markRead = add(head, tool("newmail", "标为未读", () -> mark(m, false, this::afterFlag)), 44, 44);
    gap(head, 8);
    detailStar = add(head, tool("star", "星标", () -> mark(m, true, this::afterFlag)), 44, 44);
    updateMessageActions();
    LinearLayout wrap = add(pane, column(), FULL, 0, 13, 1);
    root.coat(wrap, 29, Glass.PAPER);
    pad(wrap, 0, 8, 8);
    LinearLayout article = column();
    pad(article, 19, 13, 28);
    block(article, text(m.subject, 22, NAVY, true), 0).setTextIsSelectable(true);
    LinearLayout sender = block(article, row(), 19);
    detailFace = add(sender, center("", 17, NAVY, true), 41, 41);
    avatar(detailFace, m);
    gap(sender, 11);
    LinearLayout group = add(sender, column(), 0, AUTO, 0, 1);
    block(group, text(m.sender, 16, NAVY, true), 0).setTextIsSelectable(true);
    if (!m.sender.equals(m.email) && !m.email.isEmpty())
      block(group, text(m.email, 13, SOFT, false), 3).setTextIsSelectable(true);
    block(group, text(date(m.when, true), 12, SOFT, false), 4);
    if (!m.to.isEmpty() || !m.cc.isEmpty()) {
      TextView address =
          block(
              article,
              text("收件人  " + m.to + (m.cc.isEmpty() ? "" : "\n抄送  " + m.cc), 13, SOFT, false),
              13);
      address.setMaxLines(2);
      address.setEllipsize(TextUtils.TruncateAt.END);
      tap(
          address,
          () -> sheet("收件信息", "发件人  " + m.email + "\n\n" + address.getText(), "关闭", () -> {}));
    }
    add(article, new View(this), FULL, 1, 17, 0).setBackgroundColor(HAIR);
    TextView articleText = block(article, text("正在获取正文…", 16, NAVY, false), 17);
    articleText.setLineSpacing(d(6), 1);
    articleText.setTextIsSelectable(true);
    add(wrap, scroll(article), FULL, FULL);
    LinearLayout bar = add(pane, row(), FULL, 62, 11, 0);
    root.coat(bar, 30, Glass.PANEL);
    boolean draft = Mailbox.DRAFT.equals(m.folder);
    boolean restore = Arrays.asList(Mailbox.ARCH, Mailbox.JUNK, Mailbox.TRASH).contains(m.folder);
    shortcut(bar, draft ? "compose" : "reply", draft ? "继续编辑" : "回复", () -> rework(m, false));
    shortcut(bar, "forward", "转发", () -> rework(m, true));
    shortcut(
        bar,
        restore ? "inbox" : "archive",
        restore ? "移回" : "归档",
        () -> confirmMove(m, restore ? Mailbox.IN : Mailbox.ARCH));
    shortcut(bar, "dots", "更多", () -> manage(m));
    push(pane);
    if (offline) {
      currentBody = snapshot.texts.get(MailRules.id(m));
      articleText.setText(currentBody == null ? "这封邮件还没有保存正文，请联网后刷新。" : currentBody);
      if (currentBody != null) codeAction(m, article, currentBody);
      return;
    }
    if (demo) {
      currentBody = m.sample;
      articleText.setText(currentBody);
      codeAction(m, article, currentBody);
      m.unread = false;
      rememberOpened(m);
      afterFlag();
    } else fetchBody(m, article, articleText);
  }

  void rework(Mailbox.Item m, boolean forward) {
    if (busy || currentBody == null) {
      toast("请等正文加载完成");
      return;
    }
    Mailbox.Outgoing out = new Mailbox.Outgoing();
    if (!forward && Mailbox.DRAFT.equals(m.folder)) {
      out.to = m.to;
      out.cc = m.cc;
      out.bcc = m.bcc;
      out.subject = m.subject;
      out.body = currentBody;
      sheet("编辑草稿副本", "将复制收件信息和当前可见的正文，原草稿会保留。附件需重新添加。", "继续编辑", () -> compose(out, "编辑副本"));
      return;
    }
    if (!forward) {
      boolean multiple = !m.cc.isEmpty() || m.to.contains(",") || m.reply.contains(",");
      if (multiple) {
        LinearLayout p = menuSheet("选择回复方式");
        menuRow(p, "reply", "回复发件人", "", () -> replyTo(m, false));
        menuRow(p, "reply", "全部回复", "", () -> replyTo(m, true));
        return;
      }
      replyTo(m, false);
      return;
    }
    String prefix = forward ? "Fwd: " : "Re: ";
    out.subject =
        (m.subject.regionMatches(true, 0, prefix, 0, prefix.length()) ? "" : prefix) + m.subject;
    out.body =
        "\n\n"
            + (forward ? "---------- 转发的邮件 ----------" : "---------- 原邮件 ----------")
            + "\n发件人  "
            + m.sender
            + " <"
            + m.email
            + ">\n时间  "
            + date(m.when, true)
            + "\n主题  "
            + m.subject
            + "\n\n"
            + currentBody;
    compose(out, forward ? "转发" : "回复");
  }

  void replyTo(Mailbox.Item m, boolean all) {
    try {
      Mailbox.Outgoing o = Mailbox.reply(m, demo ? "demo@example.org" : account, all);
      o.body =
          "\n\n---------- 原邮件 ----------\n发件人  "
              + m.sender
              + " <"
              + m.email
              + ">\n时间  "
              + date(m.when, true)
              + "\n主题  "
              + m.subject
              + "\n\n"
              + currentBody;
      compose(o, all ? "全部回复" : "回复");
    } catch (Exception e) {
      toast("无法识别原邮件的地址，请手动写信");
    }
  }

  void mark(Mailbox.Item m, boolean star, Runnable done) {
    if (readonly()) return;
    if (busy) return;
    boolean next = star ? !m.starred : m.unread;
    Runnable change =
        () -> {
          if (star) m.starred = next;
          else m.unread = !next;
          done.run();
        };
    if (demo) {
      change.run();
      return;
    }
    Mailbox b = box;
    task(
        () -> {
          b.flag(m, star, next);
          return true;
        },
        ok -> change.run(),
        e -> toast(problem(e)));
  }

  void fetchBody(Mailbox.Item m, LinearLayout article, TextView text) {
    Mailbox b = box;
    task(
        () -> {
          Mailbox.Body content = b.openAndRead(m);
          if (content.plain.isEmpty() && !content.html.isEmpty()) {
            String markup =
                content
                    .html
                    .replaceAll("(?is)<(script|style|head)\\b[^>]*>.*?</\\1\\s*>", "")
                    .replaceAll("(?i)</(tr|td|th)>", "<br>");
            content.plain =
                Html.fromHtml(markup, Html.FROM_HTML_MODE_COMPACT)
                    .toString()
                    .replace("\ufffc", "")
                    .replaceAll("\\n{3,}", "\n\n")
                    .trim();
          }
          return content;
        },
        content -> {
          currentBody = content.plain;
          rememberOpened(m);
          if (content.seen) m.unread = false;
          else toast("已打开正文，未能同步已读状态");
          m.snippet = Mailbox.snippet(currentBody);
          codeAction(m, article, currentBody);
          snapshot.remember(m, currentBody);
          afterFlag();
          text.setText(content.plain.isEmpty() ? "这封邮件没有可显示的文字正文。" : content.plain);
          if (content.truncated) block(article, text("正文过长，已显示可读取的部分。", 13, SOFT, false), 14);
          if (!content.files.isEmpty()) {
            block(article, text("附件  ·  " + content.files.size(), 15, NAVY, true), 23);
            for (Mailbox.FilePart f : content.files) {
              LinearLayout button = block(article, row(), 10);
              pad(button, 15, 12, 12);
              root.coat(button, 18, Glass.LIGHT);
              add(button, text(f.name, 14, ACCENT, false), 0, AUTO, 0, 1);
              gap(button, 7);
              add(button, glyph("download"), 22, 25);
              tap(button, () -> choose(f));
            }
          }
        },
        e -> {
          String cached = snapshot.texts.get(MailRules.id(m));
          if (cached != null) {
            currentBody = cached;
            text.setText("离线副本\n\n" + cached);
            codeAction(m, article, cached);
          } else text.setText(problem(e));
          TextView retry = block(article, action("重新加载正文", true, () -> {}), 14);
          tap(
              retry,
              () -> {
                if (!busy) {
                  article.removeView(retry);
                  text.setText("正在获取正文…");
                  fetchBody(m, article, text);
                }
              });
        });
  }

  void choose(Mailbox.FilePart file) {
    if (busy) return;
    chosen = file;
    Intent intent =
        new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/octet-stream")
            .putExtra(Intent.EXTRA_TITLE, file.name);
    try {
      startActivityForResult(intent, 77);
    } catch (ActivityNotFoundException e) {
      toast("未找到系统文件选择器");
    }
  }

  @Override
  protected void onActivityResult(int code, int result, Intent answer) {
    super.onActivityResult(code, result, answer);
    if (code == 79) {
      if (research != null) research.selectedFile(result == RESULT_OK && answer != null ? answer.getData() : null);
      return;
    }
    if (code == 78) {
      if (editor != null && result == RESULT_OK && answer != null) editor.pick(answer.getData());
      return;
    }
    if (code != 77
        || result != RESULT_OK
        || answer == null
        || chosen == null
        || opened == null
        || box == null) return;
    Uri where = answer.getData();
    if (where == null || !"content".equals(where.getScheme())) return;
    Mailbox.Item item = opened;
    Mailbox.FilePart file = chosen;
    chosen = null;
    Mailbox b = box;
    toast("正在保存附件…");
    task(
        () -> {
          try (OutputStream stream = getContentResolver().openOutputStream(where, "w")) {
            if (stream == null) throw new IOException();
            b.save(item, file, stream);
          }
          return true;
        },
        ok -> toast("附件已保存"),
        e -> toast("保存未完成，请检查文件。单个附件限 50 MB。"));
  }

  void compose(Mailbox.Outgoing out, String label) {
    if (readonly()) return;
    if (editor != null || busy) return;
    editor = new WritePane(out, label);
  }

  final class WritePane {
    final Mailbox.Outgoing out;
    final LinearLayout pane = column(), content = column(), files = column();
    final EditText to, cc, bcc, subject, body;
    final TextView send, draft;
    final String initial;

    WritePane(Mailbox.Outgoing msg, String label) {
      out = msg;
      pad(pane, 13, 10, 10);
      LinearLayout head = block(pane, row(), 0);
      add(head, tool("close", "关闭写信", this::askClose), 44, 44);
      gap(head, 10);
      add(head, one(label, 18, NAVY, true), 0, AUTO, 0, 1);
      draft = add(head, center("存草稿", 14, ACCENT, true), 66, 44);
      tap(draft, () -> prepare(true));
      gap(head, 5);
      send = add(head, center("发送", 15, WHITE, true), 68, 42);
      root.coat(send, 22, Glass.BLUE);
      tap(send, () -> prepare(false));
      LinearLayout paper = add(pane, column(), FULL, 0, 12, 1);
      root.coat(paper, 28, Glass.PAPER);
      pad(paper, 0, 9, 9);
      pad(content, 18, 4, 19);
      LinearLayout info = block(content, row(), 0);
      add(info, one(demo ? "预览模式 · 不会对外发信" : account, 13, SOFT, false), 0, AUTO, 0, 1);
      TextView expand = add(info, center("抄送 / 密送", 13, ACCENT, true), 88, 41);
      int address = InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS;
      to = line("收件人", "邮箱地址，多个用逗号分隔", out.to, address);
      LinearLayout other = block(content, column(), 0);
      cc = line(other, "抄送", "可选", out.cc, address);
      bcc = line(other, "密送", "可选", out.bcc, address);
      if (out.cc.isEmpty() && out.bcc.isEmpty()) other.setVisibility(View.GONE);
      tap(
          expand,
          () -> {
            boolean show = other.getVisibility() != View.VISIBLE;
            if (!show && (cc.length() > 0 || bcc.length() > 0)) {
              toast("清空抄送和密送地址后可收起");
              return;
            }
            other.setVisibility(show ? View.VISIBLE : View.GONE);
            expand.setText(show ? "收起" : "抄送 / 密送");
          });
      subject = line("主题", "邮件主题", out.subject, InputType.TYPE_CLASS_TEXT);
      LinearLayout tools = block(content, row(), 3);
      add(tools, new Symbol(MailActivity.this, "attach", ACCENT), 24, 41);
      gap(tools, 6);
      add(tools, one("添加附件", 14, ACCENT, true), 0, AUTO, 0, 1);
      add(tools, one("合计 15 MB 以内", 12, SOFT, false), AUTO, AUTO);
      tap(tools, this::attach);
      block(content, files, 0);
      if (label.equals("转发") || label.equals("编辑副本"))
        block(content, text("已复制可见正文，原附件需重新添加。", 12, SOFT, false), 4);
      body = block(content, field("写下正文…", InputType.TYPE_CLASS_TEXT), 13);
      body.setSingleLine(false);
      body.setInputType(
          InputType.TYPE_CLASS_TEXT
              | InputType.TYPE_TEXT_FLAG_MULTI_LINE
              | InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
      body.setGravity(Gravity.START | Gravity.TOP);
      body.setMinLines(9);
      body.setImeOptions(EditorInfo.IME_ACTION_NONE | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
      body.setLineSpacing(d(5), 1);
      body.setText(out.body);
      body.setSelection(label.equals("编辑副本") ? body.length() : 0);
      add(paper, scroll(content), FULL, FULL);
      initial = state();
      push(pane);
      if (out.to.isEmpty()) to.requestFocus();
      else body.requestFocus();
    }

    EditText line(String name, String hint, String value, int type) {
      return line(content, name, hint, value, type);
    }

    EditText line(LinearLayout group, String name, String hint, String value, int type) {
      LinearLayout strip = block(group, row(), 0);
      add(strip, one(name, 14, SOFT, false), 61, 48);
      EditText edit = add(strip, field(hint, type), 0, 48, 0, 1);
      edit.setContentDescription(name);
      edit.setTextSize(15);
      edit.setText(value);
      edit.setImeOptions(EditorInfo.IME_ACTION_NEXT | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
      add(group, new View(MailActivity.this), FULL, 1).setBackgroundColor(HAIR);
      return edit;
    }

    String state() {
      return to.getText()
          + "\0"
          + cc.getText()
          + "\0"
          + bcc.getText()
          + "\0"
          + subject.getText()
          + "\0"
          + body.getText();
    }

    void attach() {
      if (busy) return;
      if (out.parts.size() >= 6) {
        toast("每封最多添加 6 个附件");
        return;
      }
      Intent select =
          new Intent(Intent.ACTION_OPEN_DOCUMENT)
              .addCategory(Intent.CATEGORY_OPENABLE)
              .setType("*/*");
      try {
        startActivityForResult(select, 78);
      } catch (ActivityNotFoundException e) {
        toast("未找到系统文件选择器");
      }
    }

    void pick(Uri uri) {
      if (uri == null || !"content".equals(uri.getScheme()) || busy) return;
      int used = 0;
      for (byte[] part : out.parts) used += part.length;
      int allowance = 15 * 1024 * 1024 - used;
      String fallback = "附件-" + (out.parts.size() + 1);
      send.setText("读取中");
      task(
          () -> {
            String name = fallback;
            String key = android.provider.OpenableColumns.DISPLAY_NAME;
            try (android.database.Cursor cursor =
                getContentResolver().query(uri, new String[] {key}, null, null, null)) {
              if (cursor != null && cursor.moveToFirst()) {
                String n = Mailbox.clean(cursor.getString(0)).replace('/', '_').replace('\\', '_');
                if (!n.isEmpty()) name = n.length() > 180 ? n.substring(0, 180) : n;
              }
            } catch (Exception ignored) {
            }
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            try (InputStream in = getContentResolver().openInputStream(uri)) {
              if (in == null) throw new IOException();
              byte[] chunk = new byte[16384];
              int n;
              while ((n = in.read(chunk)) != -1) {
                if (buffer.size() + n > allowance) throw new Mailbox.Notice("附件合计请控制在 15 MB 内。");
                buffer.write(chunk, 0, n);
              }
            }
            return new AbstractMap.SimpleEntry<String, byte[]>(name, buffer.toByteArray());
          },
          part -> {
            send.setText("发送");
            out.names.add(part.getKey());
            out.parts.add(part.getValue());
            chips();
          },
          e -> {
            send.setText("发送");
            toast(e instanceof Mailbox.Notice ? e.getMessage() : "无法读取该附件，请重新选择");
          });
    }

    void chips() {
      files.removeAllViews();
      for (int j = 0; j < out.parts.size(); j++) {
        final int index = j;
        LinearLayout r = block(files, row(), 5);
        root.coat(r, 15, Glass.LIGHT);
        r.setPadding(d(12), 0, 0, 0);
        add(r, one(out.names.get(j), 13, NAVY, false), 0, AUTO, 0, 1);
        gap(r, 8);
        add(r, one((out.parts.get(j).length + 1023) / 1024 + " KB", 12, SOFT, false), AUTO, AUTO);
        Symbol drop = add(r, glyph("close"), 42, 43);
        drop.setContentDescription("移除附件 " + out.names.get(j));
        tap(
            drop,
            () -> {
              if (!busy) {
                out.parts.remove(index);
                out.names.remove(index);
                chips();
              }
            });
      }
    }

    void askClose() {
      if (busy) {
        toast("请等当前操作完成");
        return;
      }
      if (initial.equals(state()) && out.parts.isEmpty()) {
        close();
        return;
      }
      LinearLayout p = menuSheet("保留这封邮件？");
      menuRow(p, "compose", "保存草稿", demo ? "仅预览" : "邮箱服务器", () -> prepare(true));
      menuRow(p, "trash", "放弃本次编辑", "", this::close);
    }

    void close() {
      hideKeys();
      editor = null;
      page.removeView(pane);
      page.getChildAt(page.getChildCount() - 1).setVisibility(View.VISIBLE);
    }

    void prepare(boolean save) {
      if (busy) return;
      out.to = to.getText().toString().trim();
      out.cc = cc.getText().toString().trim();
      out.bcc = bcc.getText().toString().trim();
      out.subject = Mailbox.clean(subject.getText().toString());
      out.body = body.getText().toString();
      if (out.to.isEmpty()
          && out.cc.isEmpty()
          && out.bcc.isEmpty()
          && out.subject.isEmpty()
          && out.body.trim().isEmpty()
          && out.parts.isEmpty()) {
        toast("请先填写邮件内容");
        return;
      }
      try {
        if (Mailbox.addresses(out.to).length == 0 && !save) {
          toast("请填写收件人邮箱地址");
          to.requestFocus();
          return;
        }
        Mailbox.addresses(out.cc);
        Mailbox.addresses(out.bcc);
      } catch (Exception e) {
        toast("请检查收件人、抄送和密送地址，多个地址用逗号分隔");
        return;
      }
      hideKeys();
      if (save) {
        submitMessage(true);
        return;
      }
      String check =
          (demo ? "预览模式，不会对外发信。" : "发件人  " + account)
              + "\n\n收件人  "
              + out.to
              + (out.cc.isEmpty() ? "" : "\n抄送  " + out.cc)
              + (out.bcc.isEmpty() ? "" : "\n密送  " + out.bcc)
              + "\n\n主题  "
              + (out.subject.isEmpty() ? "（无主题）" : out.subject)
              + (out.names.isEmpty() ? "" : "\n附件  " + TextUtils.join("、", out.names))
              + (out.body.trim().isEmpty() ? "\n正文为空" : "");
      sheet("核对邮件", check, demo ? "模拟发送" : "确认发送", () -> submitMessage(false));
    }

    void submitMessage(boolean save) {
      if (busy) return;
      String key = save ? Mailbox.DRAFT : Mailbox.SENT;
      if (demo) {
        Mailbox.Item m = new Mailbox.Item();
        m.folder = key;
        m.uid = samples.size() + 1;
        m.to = out.to;
        m.cc = out.cc;
        m.bcc = out.bcc;
        m.email = "demo@example.org";
        m.sender = "我";
        m.subject = out.subject.isEmpty() ? "（无主题）" : out.subject;
        m.when = System.currentTimeMillis();
        m.sample =
            out.body + (out.names.isEmpty() ? "" : "\n\n示例附件  " + TextUtils.join("、", out.names));
        m.snippet = Mailbox.snippet(m.sample);
        samples.add(0, m);
        close();
        demoPage();
        applyFilter(false);
        toast(save ? "示例草稿已保存" : "模拟发送完成，未实际发信");
        return;
      }
      Mailbox b = box;
      send.setText(save ? "保存中" : "发送中");
      for (EditText field : new EditText[] {to, cc, bcc, body, subject}) field.setEnabled(false);
      task(
          () -> {
            if (save) b.draft(out);
            else b.send(out);
            return true;
          },
          ok -> {
            close();
            toast(save ? "已保存至草稿箱" : "发件服务器已接收邮件");
            if (opened != null) reloadPending = true;
            else if (location.equals(key)) refresh(false);
          },
          e -> {
            send.setText("发送");
            for (EditText field : new EditText[] {to, cc, bcc, body, subject})
              field.setEnabled(true);
            String info =
                e instanceof Mailbox.Notice
                    ? e.getMessage()
                    : save
                        ? "请检查草稿箱和 IMAP 权限。已保留本次编辑。"
                        : "请检查客户端授权码和 SMTP 权限。若连接中断，邮件可能已经发出，请核对后再重试。";
            sheet(save ? "未能确认草稿保存结果" : "未能确认发送结果", info, "返回编辑", () -> {});
          });
    }
  }
}
