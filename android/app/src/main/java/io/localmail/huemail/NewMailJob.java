package io.localmail.huemail;

import android.app.*;
import android.app.job.*;
import android.content.*;
import android.os.*;
import java.util.concurrent.*;

/** Periodic IMAP check. No application server and no mailbox content in notifications. */
public final class NewMailJob extends JobService {
  static final int JOB = 20701;
  static final String CHANNEL = "hmail.incoming";
  private final ExecutorService worker = Executors.newSingleThreadExecutor();
  private volatile Future<?> work;
  private volatile JobParameters active;

  static SharedPreferences prefs(Context c) {
    return c.getSharedPreferences("new-mail", MODE_PRIVATE);
  }

  static boolean enabled(Context c, String user) {
    return prefs(c).getBoolean("enabled." + OfflineStore.id(user), false);
  }

  static boolean canNotify(Context c) {
    NotificationManager nm = c.getSystemService(NotificationManager.class);
    NotificationChannel channel = nm.getNotificationChannel(CHANNEL);
    return nm.areNotificationsEnabled()
        && (channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE);
  }

  static synchronized void disable(Context c, String user) {
    String id = OfflineStore.id(user);
    prefs(c).edit().remove("enabled." + id).remove("gen." + id).remove("last." + id).apply();
    c.getSystemService(NotificationManager.class).cancel(id, JOB);
    for (String k : prefs(c).getAll().keySet()) if (k.startsWith("enabled.")) return;
    c.getSystemService(JobScheduler.class).cancel(JOB);
  }

  static synchronized boolean enable(Context context, String account, Mailbox.Page page) {
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    manager.createNotificationChannel(
        new NotificationChannel(CHANNEL, "新邮件", NotificationManager.IMPORTANCE_DEFAULT));
    if (!canNotify(context)) return false;
    JobScheduler js = context.getSystemService(JobScheduler.class);
    try {
      if (js.getPendingJob(JOB) == null) {
        JobInfo info =
            new JobInfo.Builder(JOB, new ComponentName(context, NewMailJob.class))
                .setPersisted(true)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setPeriodic(15 * 60 * 1000L)
                .build();
        if (js.schedule(info) != JobScheduler.RESULT_SUCCESS) return false;
      }
    } catch (RuntimeException e) {
      return false;
    }
    String id = OfflineStore.id(account);
    MailRules.Delta delta = new MailRules.Delta(0, 0, page);
    prefs(context)
        .edit()
        .putLong("gen." + id, delta.validity)
        .putLong("last." + id, delta.high)
        .putBoolean("enabled." + id, true)
        .apply();
    return true;
  }

  private void check(JobParameters job, String[] pair) {
    if (active != job || !enabled(this, pair[0]) || !canNotify(this)) return;
    try (Mailbox box = new Mailbox(pair[0], pair[1])) {
      Mailbox.Page page = box.notificationPage();
      ResearchSync.background(this,pair[0],box);
      synchronized (NewMailJob.class) {
        if (active != job || !enabled(this, pair[0]) || !canNotify(this)) return;
        SharedPreferences settings = prefs(this);
        String id = OfflineStore.id(pair[0]);
        MailRules.Delta delta =
            new MailRules.Delta(
                settings.getLong("gen." + id, 0), settings.getLong("last." + id, 0), page);
        if (delta.validity <= 0) return;
        if (delta.unread > 0) {
          Intent open =
              new Intent(this, MailActivity.class)
                  .setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP)
                  .putExtra("mailbox", id);
          PendingIntent pending =
              PendingIntent.getActivity(
                  this,
                  id.hashCode(),
                  open,
                  PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
          Notification n =
              new Notification.Builder(this, CHANNEL)
                  .setSmallIcon(R.drawable.status_mail)
                  .setContentTitle("收到新邮件")
                  .setContentText("打开 hmail 查看收件箱")
                  .setCategory(Notification.CATEGORY_EMAIL)
                  .setVisibility(Notification.VISIBILITY_PRIVATE)
                  .setContentIntent(pending)
                  .setAutoCancel(true)
                  .build();
          getSystemService(NotificationManager.class).notify(id, JOB, n);
        }
        settings
            .edit()
            .putLong("gen." + id, delta.validity)
            .putLong("last." + id, delta.high)
            .apply();
      }
    } catch (Exception ignored) {
      /* A later periodic run can recover. Do not log credentials or messages. */
    }
  }

  @Override
  public boolean onStartJob(JobParameters job) {
    active = job;
    work =
        worker.submit(
            () -> {
              try {
                for (String[] pair : new Vault(this).accounts()) {
                  if (job != active) break;
                  check(job, pair);
                }
              } finally {
                new Handler(Looper.getMainLooper())
                    .post(
                        () -> {
                          if (active == job) {
                            active = null;
                            jobFinished(job, false);
                          }
                        });
              }
            });
    return true;
  }

  @Override
  public boolean onStopJob(JobParameters job) {
    active = null;
    if (work != null) work.cancel(true);
    return false;
  }

  @Override
  public void onDestroy() {
    active = null;
    worker.shutdownNow();
    super.onDestroy();
  }
}
