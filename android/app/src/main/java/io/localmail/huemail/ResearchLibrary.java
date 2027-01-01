package io.localmail.huemail;

import static io.localmail.huemail.Screen.*;

import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.text.*;
import android.view.*;
import android.view.inputmethod.EditorInfo;
import android.widget.*;
import java.io.*;
import java.util.*;
import org.json.*;

/** Native literature search. Only explicit taps open publisher and external full-text links. */
final class ResearchLibrary {
  private final MailActivity a;
  private final ResearchPanel panel;
  private JSONArray atlas;
  private int group, source, order, year;
  private String query = "", last = "", scholar = "";
  private Thread worker;
  private PaperFinder.Results results;

  ResearchLibrary(MailActivity activity, ResearchPanel panel) {
    a = activity;
    this.panel = panel;
  }

  void stop() {
    if (worker != null) worker.interrupt();
    worker = null;
  }

  void reset() {
    stop();
    group = source = order = year = 0;
    query = last = scholar = "";
    results = null;
  }

  void open(String url) {
    if (!PaperFinder.web(url)) {
      a.toast("链接无效");
      return;
    }
    try {
      a.startActivity(
          new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));
    } catch (Exception e) {
      a.sheet("无法打开链接", url, "复制链接", () -> copy(url));
    }
  }

  void copy(String value) {
    a.getSystemService(android.content.ClipboardManager.class)
        .setPrimaryClip(ClipData.newPlainText("hmail", value));
    a.toast("已复制");
  }

  private TextView label(LinearLayout p, String text, int size, boolean title, int gap) {
    return a.block(p, a.text(text, size, title ? a.NAVY : a.SOFT, title), gap);
  }

  private TextView button(LinearLayout p, String text, boolean hot, Runnable fn) {
    TextView v = a.add(p, a.center(text, 13, hot ? WHITE : a.NAVY, true), 0, 40, 0, 1);
    a.root.coat(v, 19, hot ? Glass.BLUE : Glass.LIGHT);
    a.tap(v, fn);
    return v;
  }

  private static String join(JSONArray data, String sep) {
    StringBuilder b = new StringBuilder();
    if (data != null)
      for (int i = 0; i < data.length(); i++) {
        if (i != 0) b.append(sep);
        b.append(data.optString(i));
      }
    return b.toString();
  }

  private LinearLayout tile(LinearLayout p) {
    LinearLayout box = a.block(p, a.column(), 10);
    a.pad(box, 14, 12, 12);
    a.root.coat(box, 17, Glass.LIGHT);
    return box;
  }

  void atlas() {
    if (atlas == null)
      try (InputStream in = a.getResources().openRawResource(R.raw.journal_catalog)) {
        atlas = new JSONArray(PaperFinder.read(in, 256 * 1024));
      } catch (Exception error) {
        a.toast("未能读取本机期刊目录");
        return;
      }
    LinearLayout page = a.menuSheet("期刊图谱");
    label(page, "选择出版机构，查看期刊方向和投稿要求", 13, false, 6);
    for (int i = 0; i < atlas.length(); i++) {
      final int k = i;
      JSONObject publisher = atlas.optJSONObject(k);
      JSONArray list = publisher.optJSONArray("journals");
      LinearLayout line = a.add(page, a.row(), FULL, 48, 10, 0);
      a.root.coat(line, 18, k == group ? Glass.BLUE : Glass.LIGHT);
      a.pad(line, 14, 0, 0);
      a.add(line, new Symbol(a, "atlas", k == group ? WHITE : a.ACCENT), 22, 24);
      a.gap(line, 10);
      a.add(
          line,
          a.one(publisher.optString("name"), 15, k == group ? WHITE : a.NAVY, true),
          0,
          FULL,
          0,
          1);
      a.add(line, a.one(list.length() + " 本", 13, k == group ? WHITE : a.SOFT, false), AUTO, FULL);
      a.tap(
          line,
          () -> {
            group = group == k ? -1 : k;
            atlas();
          });
      if (k != group) continue;
      for (int j = 0; j < list.length(); j++) {
        JSONObject journal = list.optJSONObject(j);
        LinearLayout branch = a.block(page, a.row(), 0);
        a.add(branch, new Branch(a, j + 1 == list.length()), 32, FULL);
        LinearLayout info = a.add(branch, a.column(), 0, AUTO, 6, 1);
        a.pad(info, 12, 10, 10);
        a.root.coat(info, 15, Glass.LIGHT);
        label(info, journal.optString("name"), 14, true, 0);
        label(info, join(journal.optJSONArray("scopeTags"), " · "), 12, false, 4);
        a.tap(info, () -> journal(journal));
      }
    }
  }

  private static final class Branch extends View {
    final MailActivity app;
    final boolean last;
    final Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);

    Branch(MailActivity a, boolean end) {
      super(a);
      app = a;
      last = end;
    }

    @Override
    protected void onDraw(Canvas c) {
      float x = app.d(16), y = getHeight() * .5f + app.d(3);
      p.setColor(app.ACCENT);
      p.setStrokeWidth(app.d(1));
      p.setAlpha(95);
      c.drawLine(x, 0, x, last ? y : getHeight(), p);
      c.drawLine(x, y, getWidth(), y, p);
      p.setAlpha(220);
      c.drawCircle(x, y, app.d(3), p);
    }
  }

  private void journal(JSONObject journal) {
    LinearLayout page = a.menuSheet("期刊详情");
    label(page, journal.optString("name"), 18, true, 10);
    label(
        page,
        journal.optString("cnName") + "   ·   ISSN " + journal.optString("issn"),
        13,
        false,
        6);
    label(page, join(journal.optJSONArray("scopeTags"), " · "), 14, false, 10);
    LinearLayout buttons = a.add(page, a.row(), FULL, 42, 15, 0);
    button(buttons, "查本刊论文", true, () -> search(journal));
    a.gap(buttons, 9);
    button(buttons, "设为目标刊", false, () -> panel.target(journal));
    label(page, "投稿清单", 16, true, 18);
    JSONArray items = journal.optJSONArray("checklistTemplate");
    for (int i = 0; items != null && i < items.length(); i++)
      label(page, (i + 1) + ".  " + items.optString(i), 14, false, 8);
    a.menuRow(page, "eye", "查看投稿指南", "浏览器", () -> open(journal.optString("submissionUrl")));
    a.menuRow(page, "back", "返回图谱", "", this::atlas);
  }

  private String key(JSONObject j) {
    return (j == null ? "" : j.optString("issn"))
        + "\n"
        + query
        + "\n"
        + source
        + "-"
        + year
        + "-"
        + order;
  }

  void search(JSONObject journal) {
    stop();
    String name = journal == null ? "" : journal.optString("name"),
        issn = journal == null ? "" : journal.optString("issn");
    LinearLayout page = a.menuSheet("论文检索");
    if (journal != null) {
      label(page, name, 15, true, 9);
    }
    LinearLayout row = a.add(page, a.row(), FULL, 50, 12, 0);
    a.root.coat(row, 21, Glass.LIGHT);
    a.pad(row, 12, 0, 0);
    EditText field =
        a.add(
            row,
            a.field(journal == null ? "关键词或 DOI" : "留空可查看本刊论文", InputType.TYPE_CLASS_TEXT),
            0,
            FULL,
            0,
            1);
    field.setImeOptions(
        EditorInfo.IME_ACTION_SEARCH | EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
    field.setFilters(new InputFilter[] {new InputFilter.LengthFilter(400)});
    field.setText(query);
    field.setSelection(field.length());
    if (journal != null) {
      a.menuRow(
          page,
          "close",
          "取消期刊限定",
          issn,
          () -> {
            query = field.getText().toString();
            search(null);
          });
    }
    LinearLayout options = a.add(page, a.row(), FULL, 42, 10, 0);
    String[] feeds = {"双源", "OpenAlex", "arXiv"}, sorts = {"相关度", "最新", "高引用"};
    int now = java.time.Year.now().getValue();
    int[] years = {0, now, now - 2, now - 4, now - 9};
    String[] ranges = {"不限年份", "今年", "近三年", "近五年", "近十年"};
    TextView f =
        button(
            options,
            journal == null ? feeds[source] : "OpenAlex",
            false,
            () -> {
              if (journal != null) {
                a.toast("按刊检索仅支持 OpenAlex");
                return;
              }
              query = field.getText().toString();
              source = (source + 1) % 3;
              search(null);
            });
    f.setContentDescription("切换检索来源 " + f.getText());
    a.gap(options, 5);
    button(
        options,
        ranges[year],
        false,
        () -> {
          query = field.getText().toString();
          year = (year + 1) % years.length;
          search(journal);
        });
    a.gap(options, 5);
    button(
        options,
        sorts[order],
        false,
        () -> {
          query = field.getText().toString();
          order = (order + 1) % 3;
          search(journal);
        });
    String via =
        journal != null || source == 1 ? "OpenAlex" : source == 2 ? "arXiv" : "OpenAlex 和 arXiv";
    label(
        page,
        "检索词将发送给 "
            + via
            + "。"
            + (journal == null && source != 1 && order == 2 ? "arXiv 不提供引用次数。" : ""),
        12,
        false,
        9);
    LinearLayout area = a.block(page, a.column(), 0);
    Runnable submit =
        () -> {
          String q = field.getText().toString().trim();
          if (q.isEmpty() && issn.isEmpty()) {
            a.toast("请输入关键词或 DOI");
            return;
          }
          if (worker != null) {
            a.toast("检索中，请稍候");
            return;
          }
          query = q;
          a.hideKeys();
          final String owner = a.account, request = key(journal);
          final int which = journal == null ? source : 1, from = years[year], by = order;
          area.removeAllViews();
          label(area, "正在检索…", 14, false, 14);
          final Thread job =
              new Thread(
                  () -> {
                    Thread running = Thread.currentThread();
                    try {
                      PaperFinder.Results output =
                          PaperFinder.search(q, issn, which, from, by, PaperFinder::network);
                      String url =
                          "https://scholar.google.com/scholar?q="
                              + PaperFinder.enc(
                                  (name.isEmpty() ? "" : "source:\"" + name + "\" ") + q);
                      a.runOnUiThread(
                          () -> {
                            if (worker != running) return;
                            worker = null;
                            if (a.isDestroyed()
                                || !owner.equals(a.account)
                                || !a.inResearch()
                                || !page.isAttachedToWindow()) return;
                            results = output;
                            last = request;
                            scholar = url;
                            show(area, journal);
                          });
                    } catch (Exception failure) {
                      a.runOnUiThread(
                          () -> {
                            if (worker != running) return;
                            worker = null;
                            if (page.isAttachedToWindow() && !a.isDestroyed()) {
                              area.removeAllViews();
                              label(area, "检索未完成，请检查关键词和网络。", 14, false, 12);
                            }
                          });
                    }
                  },
                  "hmail-literature");
          worker = job;
          job.start();
        };
    a.add(row, a.tool("search", "开始检索", submit), 39, 39);
    field.setOnEditorActionListener(
        (v, id, e) -> {
          submit.run();
          return true;
        });
    if (results != null && key(journal).equals(last)) show(area, journal);
    page.addOnAttachStateChangeListener(
        new View.OnAttachStateChangeListener() {
          public void onViewAttachedToWindow(View v) {}

          public void onViewDetachedFromWindow(View v) {
            stop();
          }
        });
  }

  private void show(LinearLayout page, JSONObject journal) {
    page.removeAllViews();
    for (String warning : results.warnings) label(page, warning, 14, false, 10).setTextColor(a.RED);
    if (results.papers.isEmpty() && results.warnings.isEmpty())
      label(page, "未找到匹配论文，试试缩短关键词或放宽年份。", 14, false, 12);
    if (!results.papers.isEmpty()) label(page, results.papers.size() + " 条结果", 14, true, 12);
    for (JSONObject paper : results.papers) {
      LinearLayout card = tile(page);
      label(card, paper.optString("title"), 15, true, 0);
      label(card, meta(paper), 12, false, 5);
      TextView people = label(card, paper.optString("authors"), 12, false, 4);
      people.setMaxLines(2);
      people.setEllipsize(TextUtils.TruncateAt.END);
      a.tap(card, () -> detail(paper, journal));
    }
    a.menuRow(page, "search", "在 Google 学术中查找", "浏览器", () -> open(scholar));
  }

  private String meta(JSONObject paper) {
    return paper.optString("venue")
        + (paper.optInt("year") > 0 ? " · " + paper.optInt("year") : "")
        + (paper.optInt("cited", -1) >= 0 ? " · 引用 " + paper.optInt("cited") : "");
  }

  private void detail(JSONObject paper, JSONObject journal) {
    LinearLayout page = a.menuSheet("论文详情");
    String title = paper.optString("title"),
        url = paper.optString("landingUrl"),
        pdf = paper.optString("pdfUrl");
    label(page, title, 17, true, 9).setTextIsSelectable(true);
    label(page, meta(paper), 13, false, 7);
    label(page, paper.optString("authors"), 13, false, 6);
    a.block(page, a.action("收藏到课题", true, () -> panel.savePaper(paper)), 12);
    if (PaperFinder.web(pdf)) a.menuRow(page, "download", "打开开放 PDF", "浏览器", () -> open(pdf));
    a.menuRow(page, "eye", "查看原文页面", "浏览器", () -> open(url));
    a.menuRow(page, "bookmark", "复制 BibTeX", "", () -> copy(PaperFinder.bibtex(paper)));
    if (!paper.optString("doi").isEmpty())
      a.menuRow(page, "attach", "复制 DOI", "", () -> copy(paper.optString("doi")));
    a.menuRow(
        page,
        "compose",
        "向作者索要代码或数据",
        "写草稿",
        () -> {
          Mailbox.Outgoing draft = new Mailbox.Outgoing();
          draft.subject = "Research inquiry about " + title;
          draft.body =
              "Dear authors,\n\nI read your paper “"
                  + title
                  + "” ("
                  + url
                  + ") and would like to reproduce your results for academic research. Could you"
                  + " share the implementation or advise how to access the data and any applicable"
                  + " terms?\n\n"
                  + "Thank you for your time.\n";
          a.compose(draft, "向作者写信");
        });
    a.menuRow(page, "back", "返回检索结果", "", () -> search(journal));
    if (!paper.optString("abstract").isEmpty()) {
      label(page, "摘要", 16, true, 13);
      label(page, paper.optString("abstract"), 14, false, 7).setTextIsSelectable(true);
    }
  }
}
