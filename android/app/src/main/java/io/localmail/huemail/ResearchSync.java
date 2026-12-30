package io.localmail.huemail;

import android.content.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

/** Atomic encrypted local state and pending events, independent from the disposable inbox cache. */
final class ResearchSync {
  static final String PREF = "hue.sync.v1";

  private static String user(String a) {
    return a.toLowerCase(Locale.ROOT);
  }

  private static String key(String a) {
    return OfflineStore.id(user(a));
  }

  static boolean enabled(Context c, String a) {
    return Mailbox.school(a) && c.getSharedPreferences(PREF, 0).getBoolean(key(a), false);
  }

  static void enable(Context c, String a, boolean on) {
    if (!Mailbox.school(a)) throw new IllegalArgumentException("仅支持学校主域邮箱");
    c.getSharedPreferences(PREF, 0).edit().putBoolean(key(a), on).remove("last:" + key(a)).apply();
  }

  static String lastProblem(Context c, String a) {
    String last = c.getSharedPreferences(PREF, 0).getString("last:" + key(a), "");
    if ("failed".equals(last)) return "上次同步中断，可点「科研同步」重试";
    if ("more".equals(last)) return "上轮未同步完，可再次同步";
    return "";
  }

  static synchronized void clear(Context c, String a) {
    c.getSharedPreferences(PREF, 0).edit().remove(key(a)).remove("last:" + key(a)).apply();
    new OfflineStore(c, user(a), "hmail.research.").clear();
  }

  interface Action<T> {
    T run(HueSync sync) throws Exception;
  }

  static synchronized <T> T access(Context c, String a, Action<T> action) throws Exception {
    if (!Mailbox.school(a)) throw new IllegalArgumentException("仅支持学校主域邮箱");
    OfflineStore file = new OfflineStore(c, user(a), "hmail.research.");
    return action.run(
        new HueSync(
            a,
            new HueSync.Storage() {
              public String read() throws Exception {
                if (!file.disk.getBaseFile().exists()
                    && !new File(file.disk.getBaseFile() + ".bak").exists()) return null;
                byte[] b = file.readBytes();
                try {
                  return new String(b, StandardCharsets.UTF_8);
                } finally {
                  Arrays.fill(b, (byte) 0);
                }
              }

              public void write(String s) throws Exception {
                byte[] bytes = s.getBytes(StandardCharsets.UTF_8);
                if (bytes.length > 16 * 1024 * 1024) throw new IOException("本机科研记录超过限制");
                file.writeBytes(bytes);
              }
            }));
  }

  static synchronized boolean run(Context c, Mailbox box) throws Exception {
    String user = box.syncAccount();
    if (!enabled(c, user)) throw new IllegalStateException("科研同步未开启");
    String result = "failed";
    try {
      boolean complete = access(c, user, s ->
          s.exchange(new ImapSyncTransport(box), () -> enabled(c, user)));
      result = complete ? "" : "more";
      return complete;
    } finally {
      if (enabled(c, user))
        c.getSharedPreferences(PREF, 0).edit().putString("last:" + key(user), result).apply();
    }
  }

  static void background(Context c, String a, Mailbox box) {
    if (!enabled(c, a)) return;
    try {
      run(c, box);
    } catch (Exception retry) {
      /* Pending edits remain on disk. Mail refresh must still work. */
    }
  }
}
