package io.localmail.huemail;

import android.text.InputType;
import android.widget.*;
import java.util.*;
import org.json.JSONObject;
import static io.localmail.huemail.Screen.*;

/** Local records belong to one mailbox. Preview changes never reach disk or IMAP. */
final class ResearchPanel extends ScrollView {
  private final MailActivity a;
  private final LinearLayout body;
  private final Map<String,List<JSONObject>> rows = new HashMap<>();
  private int generation;
  private String owner = "";
  String filter = "";
  private int pending;
  private final class Preview implements HueSync.Storage {
    String data;
    public String read() { return data; }
    public void write(String s) { data = s; }
  }
  private Preview preview = new Preview();

  ResearchPanel(MailActivity app) {
    super(app);
    a = app;
    setVisibility(GONE);
    setVerticalScrollBarEnabled(false);
    body = a.column();
    a.pad(body, 6, 6, 18);
    addView(body);
  }

  void reset() {
    preview = new Preview();
    owner = filter = "";
    rows.clear();
    body.removeAllViews();
    generation++;
  }

  <T> T access(ResearchSync.Action<T> action) throws Exception {
    if (a.demo) return action.run(new HueSync("preview@hue.edu.cn", preview));
    if (!a.stored) throw new IllegalStateException("请先记住登录");
    return ResearchSync.access(a, a.account, action);
  }

  void reload() {
    if (!a.inResearch()) return;
    if (!owner.equals(a.account)) {
      if (!owner.isEmpty()) reset();
      owner = a.account;
      scrollTo(0,0);
    }
    if (!a.demo && (!a.stored || !Mailbox.school(owner))) {
      body.removeAllViews();
      a.block(body, a.text("科研", 28, a.NAVY, true), 8);
      a.block(body, a.text("请使用 @hue.edu.cn 邮箱登录，并勾选「加密记住登录并缓存邮件」。课题和待办会加密保存在本机，跨设备同步可单独开启。", 16, a.SOFT, false), 18);
      a.block(body, a.action("账号设置", true, a::settings), 20);
      return;
    }
    if (body.getChildCount() == 0) a.block(body, a.text("正在读取科研记录…",15,a.SOFT,false),18);
    int ticket = ++generation;
    String user = owner;
    Preview memory = a.demo ? preview : null;
    a.worker.execute(() -> {
      try {
        ResearchSync.Action<Void> read = s -> {
          Map<String,List<JSONObject>> data = new HashMap<>();
          for (String kind : new String[]{"todo","project","bookmark","target","link"})
            data.put(kind, s.list(kind));
          int count = s.pending();
          a.runOnUiThread(() -> {
            if (!current(ticket, user)) return;
            pending = count;
            rows.clear();
            rows.putAll(data);
            render();
          });
          return null;
        };
        if (memory != null) read.run(new HueSync("preview@hue.edu.cn", memory));
        else ResearchSync.access(a, user, read);
      } catch (Exception e) {
        a.runOnUiThread(() -> {
          if (!current(ticket, user)) return;
          body.removeAllViews();
          a.block(body, a.action("无法读取本机科研记录，点此重试", false, this::reload), 18);
        });
      }
    });
  }

  private boolean current(int ticket, String user) {
    return ticket == generation && a.research == this && user.equals(a.account)
        && a.inResearch() && !a.isDestroyed();
  }

  private List<JSONObject> items(String kind) {
    if (filter.isEmpty() || kind.equals("project")) return rows.get(kind);
    List<JSONObject> selected = new ArrayList<>();
    for (JSONObject row : rows.get(kind))
      if (filter.equals(row.optString("project"))) selected.add(row);
    return selected;
  }

  private void render() {
    body.removeAllViews();
    LinearLayout head = a.block(body, a.row(), 0);
    a.add(head, a.text("科研", 28, a.NAVY, true), 0, 52, 0, 1);
    if (!a.demo) a.add(head, a.quick("refresh","科研同步设置",this::syncMenu),48,48);
    String sync = a.demo ? "预览模式 · 仅本次有效" :
        !ResearchSync.enabled(a, owner) ? "仅保存在本机" :
        (a.offline ? "离线" : "已开启同步") + " · " + pending + " 项待上传";
    a.block(body, a.one(sync, 14, a.SOFT, false), 0);
    LinearLayout summary = a.block(body, a.column(), 16);
    a.root.coat(summary, 23, Glass.LIST);
    a.pad(summary, 14, 10, 14);
    a.menuRow(summary, "folder", filter.isEmpty() ? "全部课题" : filter, "切换", () -> list("project","课题"));
    List<JSONObject> tasks = items("todo");
    int open = 0, late = 0;
    for (JSONObject t : tasks) if (!t.optBoolean("done")) {
      open++;
      if (t.optLong("dueAt",Long.MAX_VALUE) < System.currentTimeMillis()) late++;
    }
    a.block(summary, a.text(open+" 项待办"+(late>0 ? "  ·  "+late+" 项已逾期" : ""), 21, late>0?a.RED:a.NAVY, true), 12);
    if (open == 0) a.block(summary, a.text("暂无待办。也可以从邮件详情转为待办。",14,a.SOFT,false), 8);
    for (int i=0; i<Math.min(3,open); i++) {
      JSONObject t = tasks.get(i);
      LinearLayout line = a.block(summary, a.row(), 6);
      a.add(line, a.quick("select","完成 "+t.optString("title"),() -> toggle(t)),44,48);
      LinearLayout copy = a.add(line, a.column(),0,AUTO,0,1);
      a.block(copy,a.one(t.optString("title"),16,a.NAVY,true),0);
      String date = t.optString("deadlineText");
      if (!date.isEmpty()) a.block(copy,a.one(date,13,t.optLong("dueAt",Long.MAX_VALUE)<System.currentTimeMillis()?a.RED:a.SOFT,false),3);
      a.tap(copy, () -> detail("todo", t));
    }
    LinearLayout tools = a.block(summary,a.row(),14);
    a.add(tools,a.action("新建待办",true,() -> a.researchTodo(null)),0,AUTO,0,1);
    a.gap(tools,8);
    a.add(tools,a.action("新建课题",false,this::createProject),0,AUTO,0,1);
    a.block(body, a.text("课题资料",18,a.NAVY,true),20);
    section("todo","全部待办","history");
    section("bookmark","收藏论文","star");
    section("target","目标期刊","research");
    section("link","关联邮件","mail");
    if (!a.demo) a.menuRow(body,"refresh","科研同步",ResearchSync.enabled(a,owner)?"管理":"未开启",this::syncMenu);
  }

  private void section(String kind,String label,String icon) {
    a.menuRow(body,icon,label,String.valueOf(items(kind).size()),() -> list(kind,label));
  }

  private void list(String kind,String label) {
    LinearLayout page = a.menuSheet(label);
    if (kind.equals("project")) a.menuRow(page,"folder","全部课题","",() -> choose(""));
    if (kind.equals("bookmark")) a.menuRow(page,"plus","通过 DOI 收藏论文","",() -> addReference(false));
    if (kind.equals("target")) a.menuRow(page,"plus","选择目标期刊","",() -> addReference(true));
    List<JSONObject> records = items(kind);
    if (records.isEmpty()) {
      String hint = kind.equals("project") ? "点「新建课题」开始整理待办。" :
          kind.equals("todo") ? "还没有科研待办。" : kind.equals("link") ? "在邮件详情的「更多」里关联课题。" : "暂无记录，可在这里添加或从桌面端同步。";
      a.block(page,a.text(hint,15,a.SOFT,false),14);
    }
    for (JSONObject row : records) {
      if (kind.equals("project")) {
        String name = row.optString("project");
        a.menuRow(page,"folder",name,name.equals(filter)?"当前":"",() -> choose(name));
      } else {
        boolean todo = kind.equals("todo");
        a.menuRow(page,todo?"history":kind.equals("link")?"mail":"star",title(row),
            todo ? (row.optBoolean("done")?"已完成":"待完成") : "",() -> detail(kind,row));
      }
    }
  }

  private String title(JSONObject row) {
    return row.optString("title",row.optString("name",row.optString("messageId")));
  }

  private void detail(String kind,JSONObject row) {
    LinearLayout page = a.menuSheet("todo".equals(kind)?"待办详情":"资料详情");
    a.block(page,a.text(title(row),18,a.NAVY,true),12).setTextIsSelectable(true);
    for (String field : new String[]{"project","note","deadlineText","doi","landingUrl","issn","messageId"}) {
      if (row.isNull(field) || row.optString(field).isEmpty() || (field.equals("messageId") && kind.equals("link"))) continue;
      a.block(page,a.text(row.optString(field),15,a.SOFT,false),10).setTextIsSelectable(true);
    }
    if (kind.equals("bookmark") || kind.equals("target")) {
      a.menuRow(page,"trash","从课题移除","",() -> a.sheet("移除资料？",
          title(row)+"\n开启同步后，移除操作也会同步到其他设备。","确认移除",() -> change(s -> {
            s.removeReference(kind,row.getString("uuid"));
            return null;
          })));
    }
    if (kind.equals("link")) {
      a.menuRow(page,"folder","解除课题关联","",() -> a.sheet("解除课题关联？",
          "邮件本身不会删除。","确认解除",() -> change(s -> {
            s.link(row.getString("project"),row.getString("messageId"),true);
            return null;
          })));
    }
    if (kind.equals("todo")) {
      a.menuRow(page,"check",row.optBoolean("done")?"标为未完成":"标为完成","",() -> toggle(row));
      a.menuRow(page,"trash","删除待办","",() -> a.sheet("删除待办？",
          title(row)+"\n开启同步后，删除也会同步到其他设备。","确认删除",() ->
              change(s -> {s.deleteTodo(row.getString("uuid")); return null;})));
    }
  }

  private void choose(String name) {
    filter = name;
    scrollTo(0,0);
    render();
  }

  private void toggle(JSONObject row) {
    change(s -> {s.toggle(row.getString("uuid"),!row.getBoolean("done")); return null;});
  }

  void linkMail(String mid) {
    a.task(() -> access(s -> s.list("project")), projects -> {
      LinearLayout page = a.menuSheet("关联到课题");
      if (projects.isEmpty()) a.block(page,a.text("请先在科研页新建课题。",15,a.SOFT,false),12);
      for (JSONObject project : projects) {
        String name = project.optString("project");
        a.menuRow(page,"folder",name,"",() -> change(s -> {
          s.link(name,mid,false);
          return null;
        }));
      }
    }, e -> a.toast("未能读取课题"));
  }

  private void addReference(boolean journal) {
    LinearLayout form = a.menuSheet(journal?"选择目标期刊":"收藏论文");
    EditText project = input(form,"课题名（必填）");
    project.setText(filter);
    if (!journal) {
      EditText title = input(form,"论文标题");
      EditText doi = input(form,"DOI 或 https://doi.org/ 链接");
      a.block(form,a.text("仅保存题录，不联网下载论文。",14,a.SOFT,false),12);
      a.block(form,a.action("保存收藏",true,() -> {
        String p = project.getText().toString(), t = title.getText().toString(), d = doi.getText().toString();
        change(s -> s.bookmark(p,t,d));
      }),16);
      return;
    }
    try (java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(
        getResources().openRawResource(R.raw.journals),java.nio.charset.StandardCharsets.UTF_8))) {
      String line;
      while ((line = reader.readLine()) != null) {
        String[] entry = line.split("\\t");
        TextView item = a.block(form,a.text(entry[1]+"\n"+entry[2],15,a.NAVY,false),8);
        a.root.coat(item,16,Glass.LIGHT);
        a.pad(item,14,12,12);
        a.tap(item,() -> {
          String p = project.getText().toString();
          change(s -> s.target(p,entry[0],entry[1],entry[2]));
        });
      }
    } catch (java.io.IOException error) { a.toast("读取期刊目录失败"); }
  }

  private EditText input(LinearLayout form, String hint) {
    EditText field = a.field(hint,InputType.TYPE_CLASS_TEXT);
    a.add(form,field,FULL,48,12,0);
    a.root.coat(field,16,Glass.LIGHT);
    a.pad(field,12,0,0);
    return field;
  }

  private void createProject() {
    LinearLayout form = a.menuSheet("新建课题");
    EditText field = input(form,"课题名，最多 60 字");
    a.block(form,a.action("保存课题",true,() -> {
      String name = field.getText().toString().trim();
      if (name.isEmpty() || name.length()>60) {a.toast("请输入 1 至 60 字的课题名"); return;}
      change(s -> s.project(name));
    }),16);
  }

  private void change(ResearchSync.Action<String> action) {
    a.task(() -> access(action), name -> {
      a.hideKeys();
      a.dismiss();
      saved(name);
    }, e -> a.toast(e instanceof IllegalArgumentException ? e.getMessage() : "未能保存，请检查本机存储或重新加载记录"));
  }

  void saved(String project) {
    if (project != null && a.inResearch()) filter = java.text.Normalizer.normalize(project, java.text.Normalizer.Form.NFC);
    a.toast(a.demo?"已更新预览":"已保存在本机");
    reload();
    a.scheduleResearch();
  }

  void syncMenu() {
    if (a.demo || !a.stored || !Mailbox.school(a.account)) return;
    String user = a.account;
    if (!ResearchSync.enabled(a,user)) {
      a.sheet("开启科研同步？","本机已有和今后新增的课题、待办与备注、邮件标识、收藏论文和目标期刊会写入学校邮箱的 HueMail-Sync 文件夹。记录没有端到端加密，其他客户端可能可见。不上传附件或邮件正文。关闭后保留服务器记录。","开启并同步",() -> {
        ResearchSync.enable(a,user,true);
        reload();
        syncNow();
      });
      return;
    }
    LinearLayout page = a.menuSheet("科研同步");
    a.menuRow(page,"refresh","立即同步","",this::syncNow);
    a.menuRow(page,"history","关闭同步","保留记录",() -> {
      ResearchSync.enable(a,user,false);
      reload();
    });
  }

  private void syncNow() {
    Mailbox box = a.box;
    if (a.offline || box == null) {a.toast("当前离线，重新连接后可同步"); return;}
    a.task(() -> {ResearchSync.run(a,box); return true;},
        ok -> {a.toast("本轮同步完成"); reload();},
        e -> {a.toast("同步中断，本地修改会在下次重试"); reload();});
  }
}
