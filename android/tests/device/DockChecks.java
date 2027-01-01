package io.localmail.huemail;
import android.app.*;
import android.content.*;
import android.os.*;
import android.view.*;
import java.util.concurrent.atomic.AtomicReference;

/** Run only on a clean emulator. No network or real account. */
public final class DockChecks extends Instrumentation {
  MailActivity a;
  long start;
  void require(boolean ok,String word) { if(!ok)throw new AssertionError(word); }
  void ui(Runnable fn) {
    AtomicReference<Throwable> error=new AtomicReference<>();
    runOnMainSync(()->{try{fn.run();}catch(Throwable t){error.set(t);}});
    if(error.get()!=null)throw new AssertionError(error.get());
  }
  void touch(int action,float x,float y) {
    long now=SystemClock.uptimeMillis();
    if(action==0)start=now;
    MotionEvent event=MotionEvent.obtain(start,now,action,x*a.dock.getWidth(),y*a.dock.getHeight(),0);
    try {a.dock.dispatchTouchEvent(event);} finally {event.recycle();}
  }
  void tap(int index) {
    float x=(index+.5f)/a.dock.getChildCount();
    touch(0,x,.5f);touch(1,x,.5f);
  }
  void checkPress(View button, boolean bare) {
    android.graphics.drawable.Drawable bg=button.getBackground();
    android.graphics.drawable.Drawable light=a.root.pressLayer(button);
    require(light!=null && (bare ? light==button.getForeground() : light==bg),"press surface");
    Press press=new Press(button,false);
    MotionEvent down=MotionEvent.obtain(0,0,MotionEvent.ACTION_DOWN,12,12,0);
    try {
      press.onTouch(button,down);
      press.set(1);
      require(light.getLevel()==10000 && button.getScaleY()<1,"compress");
      press.set(-.12f);
      require(light.getLevel()==0 && button.getScaleY()>1,"release");
    } finally {
      press.reset();
      down.recycle();
    }
    require(button.getBackground()==bg && button.getScaleY()==1 && light.getLevel()==0,"rest");
  }
  View find(View v, String label) {
    if (v instanceof android.widget.EditText && label.contentEquals(((android.widget.EditText)v).getHint())) return v;
    if (v instanceof android.widget.TextView && label.contentEquals(((android.widget.TextView)v).getText())) return v;
    if (v instanceof ViewGroup) {
      ViewGroup children=(ViewGroup)v;
      for (int i=0;i<children.getChildCount();i++) {
        View found=find(children.getChildAt(i),label);
        if (found!=null) return found;
      }
    }
    return null;
  }
  void press(View root, String label) {
    View v=find(root,label);
    require(v!=null,label);
    while (!v.isClickable() && v.getParent() instanceof View) v=(View)v.getParent();
    require(v.performClick(),"click "+label);
  }
  void researchChecks() {
    ui(()->tap(3));
    boolean[] ok={false};
    for(int i=0;i<100 && !ok[0];i++) {
      SystemClock.sleep(140);
      ui(()->ok[0]=find(a.research,"期刊图谱")!=null);
    }
    ui(()->{
      require(ok[0],"research layout");
      press(a.research,"期刊图谱");
      press(a.shade,"IEEE Transactions on Industrial Informatics");
      require(find(a.shade,"投稿清单")!=null,"journal");
      press(a.shade,"查本刊论文");
      require(find(a.shade,"取消期刊限定")!=null,"ISSN filter");
      a.dismiss();
      press(a.research,"期刊图谱");
      press(a.shade,"IEEE Transactions on Industrial Informatics");
      press(a.shade,"设为目标刊");
      require(find(a.shade,"创建并保存")!=null,"first project");
      ((android.widget.EditText)find(a.shade,"课题名，最多 60 字")).setText("PV");
      press(a.shade,"创建并保存");
    });
    ok[0]=false;
    for(int i=0;i<100 && !ok[0];i++) {
      SystemClock.sleep(140);
      ui(()->ok[0]=!a.busy && a.shade==null && find(a.research,"PV  ›")!=null);
    }
    ui(()->{
      require(ok[0],"new project created");
      press(a.research,"目标期刊");
      require(find(a.shade,"IEEE Transactions on Industrial Informatics")!=null,"target saved");
      a.dismiss();
      press(a.research,"检索论文、关键词或 DOI");
      press(a.shade,"双源");
      require(find(a.shade,"OpenAlex")!=null,"provider filter");
      a.dismiss();
      a.applyMode(2);
      require(find(a.research,"期刊图谱")!=null && a.dark,"research dark");
      a.applyMode(1);
      a.back();
      require(!a.inResearch() && a.location.equals(Mailbox.IN),"return from research");
    });
  }
  public void onCreate(Bundle b) {super.onCreate(b);start();}
  public void onStart(){
    Bundle outcome=new Bundle();
    int code=0;
    try{
      Context context=getTargetContext();
      require(!context.getSharedPreferences("account",0).contains("data"),"blank emulator only");
      a=(MailActivity)startActivitySync(new Intent(context,MailActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
      ui(()->{
        require(MailIntro.ease(-1,0,10)==0 && MailIntro.ease(5,0,10)==.5f && MailIntro.ease(12,0,10)==1,"intro timing");
        for(int i=a.root.getChildCount()-1;i>=0;i--){
          View v=a.root.getChildAt(i);
          if(v instanceof MailIntro){
            require(v.performClick() && v.getParent()==null,"skip intro");
          }
        }
      });
      for(int i=0;i<120;i++){
        final boolean[] ready={false};ui(()->ready[0]=!a.starting && a.email!=null);
        if(ready[0])break;
        SystemClock.sleep(200);
      }
      ui(()->{require(!a.starting && a.email!=null,"login");a.startDemo();});
      SystemClock.sleep(900);
      researchChecks();
      outcome.putString("research","PASS");
      ui(()->{
        require(a.dock.getWidth()>0 && a.dock.getChildCount()==4 && a.demo,"layout");
        require(a.dock.getChildAt(0).isSelected(),"initial");
        checkPress(a.floating,false);
        checkPress(a.refreshButton,true);
        tap(1);require(a.location.equals(Mailbox.STAR) && a.dock.getChildAt(1).isSelected(),"star");
        tap(2);require(a.location.equals(Mailbox.ARCH) && a.dock.getChildAt(2).isSelected(),"archive");
        tap(3);
        require(a.inResearch() && a.dock.getChildAt(3).isSelected(),"research");
        require(a.floating.getVisibility()==View.GONE && a.location.equals(Mailbox.ARCH),"preserve mail");
        a.back();
        require(!a.inResearch() && a.dock.getChildAt(2).isSelected(),"back from research");
        touch(0,.63f,.5f);touch(2,.48f,.5f);
        require(a.location.equals(Mailbox.ARCH),"no fetch on preview");
        touch(2,.16f,.5f);touch(1,.16f,.5f);
        require(a.location.equals(Mailbox.IN) && a.dock.getChildAt(0).isSelected(),"drag");
        touch(0,.16f,.5f);touch(2,.81f,.5f);touch(3,.81f,.5f);
        require(a.location.equals(Mailbox.IN),"cancel");
        touch(0,.49f,.5f);touch(2,.5f,-.8f);touch(1,.49f,.5f);
        require(a.location.equals(Mailbox.IN),"out of bounds");
        tap(2);tap(0);tap(1);tap(0);
        require(a.location.equals(Mailbox.IN),"retarget");
        a.toggle(a.visible.get(0));
        require(a.dock.getVisibility()==View.GONE,"hide during selection");
        a.leaveSelection();
        require(a.dock.getVisibility()==View.VISIBLE,"restore after selection");
        a.drawer();require(a.shade!=null,"drawer");a.dismiss();
        a.navigate(Mailbox.SENT);
        for(int i=0;i<a.dock.getChildCount();i++)require(!a.dock.getChildAt(i).isSelected(),"wrong selection in drawer folder");
        a.applyMode(2);
        tap(0);require(a.dark && a.location.equals(Mailbox.IN),"dark");
        a.applyMode(1);
      });
      SystemClock.sleep(1150);
      ui(()->{
        require(a.list.getTranslationX()==0 && a.list.getAlpha()==1,"page rest");
        require(a.dock.getChildAt(0).isSelected(),"selection");
        a.applyMode(0);
      });
      outcome.putString("dock","PASS");
      code=-1;
    }catch(Throwable t){outcome.putString("failure",t.toString());}
    finally {if(a!=null)a.finish(); finish(code,outcome);}
  }
}
