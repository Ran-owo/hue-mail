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
  private final ResearchLibrary library;
  private final Spring slide;
  void arrive(){
    slide.snap(1);
    slide.to(0,a.root.motion && android.animation.ValueAnimator.areAnimatorsEnabled());
    reload();
  }
  void theme(){ if(rows.containsKey("project"))render(); }
  void hide(){slide.snap(0);library.stop();}
  private final Map<String,List<JSONObject>> rows = new HashMap<>();
  private int generation;
  private String owner = "";
  String filter = "";
  private int pending, captures;
  private Destination picker;
  private final class Preview implements HueSync.Storage {
    String data;
    public String read() { return data; }
    public void write(String s) { data = s; }
  }
  private Preview preview = new Preview();

  ResearchPanel(MailActivity app) {
    super(app);
    a = app;
    library=new ResearchLibrary(a,this);
    slide=new Spring(455,.82f,.001f,t->{setTranslationX(a.d(38)*t);setAlpha(1-.32f*Math.min(1,Math.abs(t)));});
    setVisibility(GONE);
    setVerticalScrollBarEnabled(false);
    body = a.column();
    a.pad(body, 6, 6, 18);
    addView(body);
  }

  void reset() {
    hide();library.reset();
    preview = new Preview();
    picker = null;
    pending = captures = 0;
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
          int count = s.pending(), files = s.pendingCaptures();
          a.runOnUiThread(() -> {
            if (!current(ticket, user)) return;
            pending = count;
            captures = files;
            rows.clear();
            rows.putAll(data);
            if (!filter.isEmpty() && !hasProject(filter)) filter = "";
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

  private boolean hasProject(String name) {
    for (JSONObject p : items("project")) if (name.equals(p.optString("project"))) return true;
    return false;
  }

  private boolean enabled() {
    return !a.demo && a.stored && owner.equals(a.account) && ResearchSync.enabled(a, owner);
  }

  private String syncStatus() {
    if (a.demo) return "预览模式 · 仅本次有效";
    boolean on = enabled();
    String status = on ? (a.offline || a.box == null ? "离线 · 已开启同步" : "已开启同步") : "同步未开启 · 新修改仅存本机";
    if (on) status += pending == 0 ? " · 暂无待上传项" : " · " + pending + " 项待上传";
    if (captures > 0) status += "\n" + captures + " 项速传" + (on ? "待上传" : "已暂停，重新开启后会上传");
    String problem = on ? ResearchSync.lastProblem(a, owner) : "";
    return status + (problem.isEmpty() ? "" : "\n" + problem);
  }

  private void render() {
    body.removeAllViews();
    LinearLayout head=a.block(body,a.row(),0);
    a.add(head,a.text("科研",26,a.NAVY,true),0,50,0,1);
    TextView status=a.add(head,a.center(a.demo?"预览模式":!enabled()?"仅本机":a.offline?"离线":pending>0?pending+" 项待同步":"同步已开启",13,a.NAVY,true),AUTO,36);
    a.pad(status,14,0,0);a.root.coat(status,18,Glass.LIGHT);
    a.tap(status,()->{if(a.demo)a.sheet("预览模式","预览数据仅本次有效，不会写入邮箱。","知道了",()->{});else syncMenu();});
    a.gap(head,8);a.add(head,a.appearance(),39,39);
    if(!a.demo && (captures>0 || enabled()&&!ResearchSync.lastProblem(a,owner).isEmpty()))
      a.block(body,a.text(syncStatus(),13,a.SOFT,false),6);
    LinearLayout search=a.add(body,a.row(),FULL,48,10,0);
    a.pad(search,17,0,0);a.root.coat(search,24,Glass.CHIP);
    a.add(search,a.glyph("search"),21,23);a.gap(search,10);
    a.add(search,a.one("检索论文、关键词或 DOI",15,a.SOFT,false),0,AUTO,0,1);
    a.add(search,a.glyph("next"),16,20);a.tap(search,()->library.search(null));
    List<JSONObject> tasks=items("todo");
    int open=0,late=0;
    for(JSONObject t:tasks)if(!t.optBoolean("done")){
      open++;if(ResearchTask.late(t,System.currentTimeMillis()))late++;
    }
    FrameLayout cover=a.add(body,new FrameLayout(a),FULL,124,14,0);
    cover.addView(new ResearchArt(a),new FrameLayout.LayoutParams(FULL,FULL));
    LinearLayout words=a.column();words.setGravity(android.view.Gravity.CENTER_VERTICAL);
    a.pad(words,18,0,0);cover.addView(words,new FrameLayout.LayoutParams(FULL,FULL));
    a.block(words,a.text("课题空间",13,0xffd9edff,false),0);
    boolean empty=items("project").isEmpty();
    String title=filter.isEmpty()?(empty?"创建第一个课题":"全部课题"):filter;
    a.add(words,a.one(title+"  ›",21,WHITE,true),a.width(252,74),AUTO,7,0);
    a.block(words,a.text(open+" 项待办    ·    "+items("bookmark").size()+" 篇收藏",13,0xffd9edff,false),8);
    a.tap(cover,()->{if(empty)createProject();else list("project","切换课题");});
    LinearLayout nav=a.add(body,a.row(),FULL,82,10,0);
    shortcut(nav,"folder","课题空间",0xff377af2,()->list("project","课题空间"));
    shortcut(nav,"atlas","期刊图谱",0xff7651d6,library::atlas);
    shortcut(nav,"bookmark","论文收藏",0xff087f80,()->list("bookmark","论文收藏"));
    shortcut(nav,"target","目标期刊",0xffcc5632,()->list("target","目标期刊"));
    LinearLayout line=a.add(body,a.row(),FULL,42,5,0);
    a.add(line,a.one("近期待办",18,a.NAVY,true),0,FULL,0,1);
    if(late>0){a.add(line,a.one(late+" 项逾期",13,a.RED,true),AUTO,FULL);a.gap(line,10);}
    TextView all=a.add(line,a.one("全部 "+tasks.size()+"  ›",14,a.ACCENT,true),AUTO,FULL);
    a.tap(all,()->list("todo","全部待办"));
    LinearLayout summary=a.block(body,a.column(),3);a.root.coat(summary,21,Glass.LIST);
    a.pad(summary,11,8,10);
    if(open==0){
      a.block(summary,a.text(tasks.isEmpty()?"还没有待办":"待办已全部完成",15,a.NAVY,true),6);
      a.block(summary,a.text("可从邮件的「更多」中添加待办",13,a.SOFT,false),5);
    }
    for(int i=0;i<Math.min(3,open);i++){
      JSONObject t=tasks.get(i);
      LinearLayout task=a.block(summary,a.row(),6);
      a.add(task,a.quick("select","完成 "+t.optString("title"),()->toggle(t)),42,52);
      taskRow(a.add(task,a.column(),0,AUTO,0,1),t);
    }
    LinearLayout tools=a.add(summary,a.row(),FULL,44,13,0);
    TextView add=a.add(tools,a.center("＋  新建待办",15,WHITE,true),0,FULL,0,1);
    a.root.coat(add,22,Glass.BLUE);a.tap(add,()->a.researchTodo(null));
    a.gap(tools,8);
    TextView create=a.add(tools,a.center("新建课题",15,a.ACCENT,true),0,FULL,0,1);
    a.root.coat(create,22,Glass.LIGHT);a.tap(create,this::createProject);
    a.block(body,a.text("课题资料",17,a.NAVY,true),18);
    section("link","关联邮件","mail");
    if(!a.demo)a.menuRow(body,"plus","速传到电脑",enabled()?"文件或链接":"需开启同步",()->transfer(null));
    if(!a.demo)a.menuRow(body,"refresh","科研同步",enabled()?"管理":"未开启",this::syncMenu);
  }

  private void shortcut(LinearLayout nav,String id,String name,int color,Runnable tap){
    LinearLayout slot=a.add(nav,a.column(),0,FULL,0,1);slot.setGravity(android.view.Gravity.CENTER);
    Symbol icon=a.add(slot,new Symbol(a,id,a.dark?WHITE:color),43,43);
    int base=color&0xffffff;
    android.graphics.drawable.GradientDrawable disk=new android.graphics.drawable.GradientDrawable(
      android.graphics.drawable.GradientDrawable.Orientation.TL_BR,new int[]{a.dark?base|0xbc000000:0xfaffffff,a.dark?base|0x62000000:base|0x42000000});
    disk.setCornerRadius(a.d(15));disk.setStroke(a.d(1),a.dark?0x65ffffff:0xcaffffff);icon.setBackground(disk);
    a.add(slot,a.center(name,13,a.NAVY,true),FULL,AUTO,7,0);
    a.tap(slot,tap);
  }

  private interface Reference {
    String save(HueSync sync, String project) throws Exception;
  }

  private void saveReference(String title, Reference ref) {
    if (!items("project").isEmpty()) {
      selectProject(d -> change(d, false, s -> ref.save(s, d.project)));
      return;
    }
    LinearLayout form = a.menuSheet("新建课题并收藏");
    a.block(form, a.text(title, 15, a.NAVY, true), 8);
    EditText field = input(form, "课题名，最多 60 字");
    Destination context = new Destination("", null);
    a.block(form, a.action("创建并保存", true, () -> {
      String name = field.getText().toString().trim();
      if (!context.current(false)) { a.toast("账号已变动，请重新操作"); return; }
      if (name.isEmpty() || name.length() > 60) { a.toast("请输入 1 至 60 字的课题名"); return; }
      change(s -> ref.save(s, s.createProject(name)));
    }), 16);
  }

  void savePaper(JSONObject paper) {
    saveReference(paper.optString("title"), (s, p) -> s.bookmarkResult(p, paper));
  }

  void target(JSONObject j) {
    saveReference(j.optString("name"), (s, p) ->
        s.target(p, j.getString("id"), j.getString("name"), j.getString("issn")));
  }

  private void openMail(String mid){
    for(Mailbox.Page page:new Mailbox.Page[]{a.data,a.snapshot.inbox}){
      if(page==null)continue;
      for(Mailbox.Item row:page.items)if(mid.equals(HueSync.mid(row.messageId))){
        a.leaveResearch();a.read(row);return;
      }
    }
    a.sheet("原邮件尚未载入","请先在邮箱载入原信，再从这里打开。","复制 Message-ID",()->library.copy(mid));
  }

  private void section(String kind,String label,String icon) {
    a.menuRow(body,icon,label,String.valueOf(items(kind).size()),() -> list(kind,label));
  }

  private void taskRow(LinearLayout line, JSONObject row) {
    long now = System.currentTimeMillis();
    String project = row.optString("project");
    a.block(line,a.one(title(row),16,a.NAVY,true),0);
    a.block(line,a.one(ResearchTask.status(row,now) + " · " + (project.isEmpty()?"未归入课题":project),13,a.SOFT,false),4);
    a.block(line,a.text(ResearchTask.deadline(row),13,ResearchTask.late(row,now)?a.RED:a.SOFT,false),3);
    a.tap(line, () -> detail("todo",row));
  }

  private void list(String kind,String label) {
    LinearLayout page = a.menuSheet(label);
    if(kind.equals("project"))a.menuRow(page,"plus","新建课题","",this::createProject);
    if(kind.equals("target"))a.menuRow(page,"atlas","期刊图谱","",library::atlas);
    if(kind.equals("bookmark"))a.menuRow(page,"search","检索论文","",()->library.search(null));
    if (kind.equals("project")) a.menuRow(page,"folder","全部课题","",() -> choose(""));
    if (kind.equals("bookmark")) a.menuRow(page,"plus","通过 DOI 收藏论文","",() -> selectProject(d -> addReference(false,d)));
    if (kind.equals("target")) a.menuRow(page,"plus","选择目标期刊","",() -> selectProject(d -> addReference(true,d)));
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
      } else if (kind.equals("todo")) {
        LinearLayout line = a.block(page,a.column(),8);
        a.root.coat(line,17,Glass.LIGHT);
        a.pad(line,12,10,10);
        taskRow(line,row);
      } else {
        a.menuRow(page,kind.equals("link")?"mail":"star",title(row),"",() -> detail(kind,row));
      }
    }
  }

  private String title(JSONObject row) {
    return row.optString("title",row.optString("name",row.optString("messageId")));
  }

  private void detail(String kind,JSONObject row) {
    LinearLayout page = a.menuSheet("todo".equals(kind)?"待办详情":"资料详情");
    a.block(page,a.text(title(row),18,a.NAVY,true),12).setTextIsSelectable(true);
    String project = row.optString("project");
    a.block(page,a.text("课题：" + (project.isEmpty()?"未归入课题":project),15,a.SOFT,false),8);
    if (kind.equals("todo")) {
      long now = System.currentTimeMillis();
      boolean revision = title(row).startsWith("返修 ·");
      a.block(page,a.text(ResearchTask.status(row,now) + "\n" + ResearchTask.details(row,java.time.ZoneId.systemDefault()),
          15,ResearchTask.late(row,now)?a.RED:a.NAVY,true),12).setTextIsSelectable(true);
      if (!row.optString("note").isEmpty()) {
        a.block(page,a.text(revision?"返修要求（桌面端摘要）":"备注",14,a.SOFT,true),16);
        a.block(page,a.text(row.optString("note"),16,a.NAVY,false),6).setTextIsSelectable(true);
        if (revision) a.block(page,a.text("标记完成仅更改待办状态。完整清单请在电脑查看和修改。",13,a.SOFT,false),8);
      }
      if (!project.isEmpty() && hasProject(project)) {
        Destination d = new Destination(project,row.optString("uuid"));
        a.menuRow(page,"star","收藏论文到此课题","DOI",() -> addReference(false,d));
        if (!a.demo) a.menuRow(page,"plus","速传到电脑",enabled()?"此课题":"需开启同步",() -> transfer(d));
      } else if (!project.isEmpty()) {
        a.block(page,a.text("课题不在本机列表中，请先同步并核对课题。",14,a.SOFT,false),12);
      }
    }
    for (String field : new String[]{"doi","landingUrl","issn","messageId"}) {
      if (row.isNull(field) || row.optString(field).isEmpty() || (field.equals("messageId") && kind.equals("link"))) continue;
      a.block(page,a.text(row.optString(field),15,a.SOFT,false),10).setTextIsSelectable(true);
    }
    if(kind.equals("bookmark")&&PaperFinder.web(row.optString("landingUrl")))
      a.menuRow(page,"eye","打开论文页","浏览器",()->library.open(row.optString("landingUrl")));
    if(kind.equals("target"))a.menuRow(page,"search","查本刊论文","",()->library.search(row));
    if(!row.isNull("messageId")&&HueSync.mid(row.optString("messageId"))!=null)
      a.menuRow(page,"mail","查看原邮件","",()->openMail(row.optString("messageId")));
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

  private final class Destination {
    final String user = owner, project, todoId;
    final Preview memory = a.demo ? preview : null;

    Destination(String project, String todoId) {
      this.project = project;
      this.todoId = todoId;
    }

    boolean current(boolean transfer) {
      return a.research == ResearchPanel.this && a.inResearch() && user.equals(a.account)
          && user.equals(owner) && (memory == null ? !a.demo && a.stored : a.demo && memory == preview)
          && (!transfer || enabled());
    }
  }

  private void selectProject(java.util.function.Consumer<Destination> next) {
    if (!filter.isEmpty() && hasProject(filter)) {
      next.accept(new Destination(filter,null));
      return;
    }
    LinearLayout page = a.menuSheet("选择课题");
    if (items("project").isEmpty()) {
      a.block(page,a.text("先新建课题，或同步电脑上的课题。",15,a.SOFT,false),10);
      a.menuRow(page,"plus","新建课题","",this::createProject);
    }
    for (JSONObject p : items("project")) {
      Destination d = new Destination(p.optString("project"),null);
      a.menuRow(page,"folder",d.project,"",() -> next.accept(d));
    }
  }

  private void addReference(boolean journal, Destination destination) {
    LinearLayout form = a.menuSheet(journal?"选择目标期刊":"收藏论文");
    a.block(form,a.text("账号："+destination.user+"\n课题："+destination.project,16,a.NAVY,true),10);
    if (!journal) {
      EditText title = input(form,"论文标题");
      EditText doi = input(form,"DOI 或 https://doi.org/ 链接");
      String hint = a.demo ? "仅用于预览。" : enabled() ? "题录将参与科研同步。" : "同步未开启，题录只保存在本机。";
      a.block(form,a.text(hint+"不下载全文，同课题相同 DOI 会更新原收藏。",14,a.SOFT,false),12);
      a.block(form,a.action("保存收藏",true,() -> {
        String t = title.getText().toString(), d = doi.getText().toString();
        change(destination,false,s -> s.bookmark(destination.project,t,d));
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
        a.tap(item,() -> change(destination,false,s -> s.target(destination.project,entry[0],entry[1],entry[2])));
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
      change(s -> s.createProject(name));
    }),16);
  }

  private void change(ResearchSync.Action<String> action) {
    change(null,false,action);
  }

  private void change(Destination d, boolean transfer, ResearchSync.Action<String> action) {
    if (a.busy) {a.toast("正在处理，请稍候"); return;}
    if (d != null && !d.current(transfer)) {a.toast("账号或同步状态已变动，请重新操作"); return;}
    FrameLayout sheet = a.shade;
    if (transfer) a.dismiss(); // Don't offer cancellation once the user committed the transfer.
    a.task(() -> {
      if (d == null) return access(action);
      ResearchSync.Action<String> checked = s -> {
        s.requireProject(d.project,d.todoId);
        if (transfer && !ResearchSync.enabled(a,d.user)) throw new IllegalArgumentException("同步已关闭，未加入速传");
        return action.run(s);
      };
      return d.memory == null ? ResearchSync.access(a,d.user,checked)
          : checked.run(new HueSync("preview@hue.edu.cn",d.memory));
    }, name -> {
      if (sheet == a.shade) {
        a.hideKeys();
        a.dismiss();
      }
      if (transfer) {
        a.toast(!enabled()?"速传已暂停，重新开启同步后会上传":a.offline?"已加入速传，联网同步后上传":"已加入速传，等待上传到邮箱");
        reload();
        a.scheduleResearch();
      } else saved(name);
    }, e -> a.toast(e instanceof IllegalArgumentException ? e.getMessage() : transfer
        ? "速传未保存，请检查存储空间或先同步待上传项" : "未能保存，请检查本机存储或重新加载记录"));
  }

  void saved(String project) {
    if (project != null && a.inResearch()) filter = java.text.Normalizer.normalize(project, java.text.Normalizer.Form.NFC);
    a.toast(a.demo?"已更新预览":!ResearchSync.enabled(a,a.account)?"已保存在本机，未开启同步":"已保存在本机，等待同步");
    reload();
    a.scheduleResearch();
  }

  private void transfer(Destination d) {
    if (!enabled()) {
      a.sheet("速传需要科研同步","请在手机和电脑上为同一账号开启科研同步，再重新选择资料。现在没有发送任何内容。","查看同步设置",this::syncMenu);
    } else if (d == null) selectProject(this::capture);
    else capture(d);
  }

  private void capture(Destination d) {
    if (!d.current(true)) {a.toast("请核对账号并开启科研同步"); return;}
    if (!HueSync.safeName(d.project,60)) {a.toast("该课题名包含电脑不支持的字符，无法速传"); return;}
    LinearLayout page = a.menuSheet("速传到电脑");
    a.block(page,a.text("课题："+d.project,16,a.NAVY,true),10);
    a.block(page,a.text("确认后才加入速传。资料会保留在邮箱同步目录，没有端到端加密。",14,a.SOFT,false),12);
    EditText link=input(page,"HTTPS 链接");
    a.block(page,a.action("核对链接",true,() -> {
      String url = link.getText().toString().trim();
      try { HueSync.checkLink(url); }
      catch (IllegalArgumentException invalid) {a.toast(invalid.getMessage()); return;}
      confirmTransfer(d,"链接："+url,s -> s.capture(d.project,null,null,url));
    }),12);
    a.block(page,a.action("选择文件（最多 10 MiB）",false,() -> {
      if (picker != null || a.busy) {a.toast("正在处理，请稍候"); return;}
      picker = d;
      try {
        a.startActivityForResult(new android.content.Intent(android.content.Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(android.content.Intent.CATEGORY_OPENABLE).setType("*/*"),79);
      } catch (android.content.ActivityNotFoundException e) {picker=null; a.toast("设备没有可用的文件选择器");}
    }),8);
  }

  private void confirmTransfer(Destination d, String what, ResearchSync.Action<String> action) {
    if (!d.current(true)) {a.toast("账号或同步状态已变动，未速传"); return;}
    LinearLayout page = a.menuSheet("核对速传");
    a.block(page,a.text("账号："+d.user+"\n课题："+d.project,16,a.NAVY,true),10);
    a.block(page,a.text(what,15,a.NAVY,false),12).setTextIsSelectable(true);
    a.block(page,a.text((a.offline?"当前离线，联网同步后上传。":"")
        +"资料会保留在邮箱，没有端到端加密。电脑需开启同账号同步，下次同步时才会保存到该课题。",14,a.SOFT,false),12);
    a.block(page,a.action("确认加入速传",true,() -> change(d,true,action)),14);
    a.block(page,a.action("取消",false,a::dismiss),8);
  }

  void selectedFile(android.net.Uri uri) {
    Destination d = picker;
    picker = null;
    if (uri == null) return;
    if (d == null || !d.current(true) || !"content".equals(uri.getScheme()) || a.busy) {
      a.toast("状态已变化，未速传，请重新选择文件");
      return;
    }
    FrameLayout sheet = a.shade;
    a.toast("正在读取文件，核对后再速传");
    a.task(() -> {
      android.content.ContentResolver resolver=a.getContentResolver();
      String file="手机文件.bin";
      try (android.database.Cursor c=resolver.query(uri,new String[]{android.provider.OpenableColumns.DISPLAY_NAME},null,null,null)) {
        if (c!=null && c.moveToFirst() && !c.isNull(0)) file=c.getString(0);
      }
      if (!HueSync.safeName(file,140)) throw new IllegalArgumentException("请修改文件名后再试");
      try (java.io.InputStream stream=resolver.openInputStream(uri)) {
        if (stream==null) throw new java.io.IOException();
        java.io.ByteArrayOutputStream out=new java.io.ByteArrayOutputStream();
        byte[] buf=new byte[32768];
        for (int n;(n=stream.read(buf))!=-1;) {
          if(out.size()+n>HueSync.MAX_CAPTURE) throw new IllegalArgumentException("文件不能超过 10 MiB");
          out.write(buf,0,n);
        }
        return android.util.Pair.create(file,out.toByteArray());
      }
    }, file -> {
      if (sheet != a.shade) return;
      confirmTransfer(d,"文件："+file.first+"\n大小："+file.second.length+" 字节",
          s -> s.capture(d.project,file.first,file.second,null));
    }, e -> a.toast(e instanceof IllegalArgumentException ? e.getMessage() : "无法读取文件，请重新选择"));
  }

  void syncMenu() {
    if (a.demo || !a.stored || !Mailbox.school(a.account)) return;
    String user = a.account;
    if (!ResearchSync.enabled(a,user)) {
      a.sheet("开启科研同步？","账号："+user+"\n本机已有和今后新增的课题、待办与备注、邮件标识、收藏发件人、收藏论文、目标期刊及主动速传的文件和链接会写入学校邮箱的 HueMail-Sync 文件夹。记录没有端到端加密，其他客户端可能可见。不会自动上传邮件附件或正文。关闭后保留服务器记录。","开启并同步",() -> {
        if (a.demo || !a.stored || !user.equals(a.account)) {a.toast("账号已变动，请重新操作"); return;}
        ResearchSync.enable(a,user,true);
        reload();
        syncNow();
      });
      return;
    }
    LinearLayout page = a.menuSheet("科研同步");
    a.block(page,a.text("上传到邮箱不代表电脑已接收。请在电脑上使用同一账号开启同步。关闭同步会暂停后续上传，不撤回已上传或正在传输的资料。",14,a.SOFT,false),12);
    a.menuRow(page,"refresh","立即同步","",this::syncNow);
    a.menuRow(page,"history","关闭同步","保留记录",() -> {
      ResearchSync.enable(a,user,false);
      reload();
    });
  }

  private void syncNow() {
    Mailbox box = a.box;
    if (a.offline || box == null) {a.toast("当前离线，重新连接后可同步"); return;}
    if (a.busy) {a.toast("正在处理，请稍候"); return;}
    a.task(() -> ResearchSync.run(a,box),
        ok -> {a.loadSenders(); a.toast(ok?"本轮邮箱同步完成":"还有记录未同步，请再次同步"); reload();},
        e -> {a.toast("同步中断，本地修改会在下次重试"); reload();});
  }
}
