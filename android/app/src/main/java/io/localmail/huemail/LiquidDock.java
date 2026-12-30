package io.localmail.huemail;

import android.animation.ValueAnimator;
import android.graphics.*;
import android.os.Build;
import android.os.SystemClock;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;

/** The indicator is one continuous lens. A drag previews a tab without fetching intermediate folders. */
final class LiquidDock extends LinearLayout {
  private final MailActivity app;
  private final float dp;
  private static final String[] NAMES = {"收件箱","星标","归档","科研"};
  private final LinearLayout[] cells = new LinearLayout[NAMES.length];
  private final Symbol[] marks = new Symbol[cells.length];
  private final TextView[] captions = new TextView[cells.length];
  private final Spring travel, pressure, presence;
  private final LiquidSurface surface;
  private final int slop;
  private final Runnable release = () -> releasePressure(false);
  private final Typeface regular = Typeface.create("sans-serif-medium", Typeface.NORMAL);
  private final Typeface strong = Typeface.create("sans-serif", Typeface.BOLD);
  private int chosen=-1, preview=-1, pointer=-1, lastTick=-1;
  private boolean dragging, initialized, cancelled;
  private float start, touchX, touchY;
  private long downTime;
  private float fastHz, savedHz;
  private boolean boosted;
  private final Runnable restoreRate = this::finishBoost;

  // Request a matching-resolution mode only for interaction. The OS retains the final choice.
  private void boost(){
    if(!motion())return;
    Display display=getDisplay();
    if(display==null)return;
    if(!boosted){
      Display.Mode current=display.getMode();
      fastHz=0;
      for(Display.Mode mode:display.getSupportedModes()){
        if(mode.getPhysicalWidth()==current.getPhysicalWidth()
            && mode.getPhysicalHeight()==current.getPhysicalHeight()
            && mode.getRefreshRate()<=144.5f)
          fastHz=Math.max(fastHz,mode.getRefreshRate());
      }
      Window w=app.getWindow();
      WindowManager.LayoutParams lp=w.getAttributes();
      if(fastHz<89 || lp.preferredDisplayModeId!=0 || lp.preferredRefreshRate>=fastHz)return;
      savedHz=lp.preferredRefreshRate;
      lp.preferredRefreshRate=fastHz;
      w.setAttributes(lp);
      boosted=true;
    }
    removeCallbacks(restoreRate);
    postDelayed(restoreRate,950);
  }

  private void finishBoost(){
    if(!boosted)return;
    removeCallbacks(restoreRate);
    boosted=false;
    Window w=app.getWindow();
    WindowManager.LayoutParams lp=w.getAttributes();
    if(lp.preferredRefreshRate==fastHz){
      lp.preferredRefreshRate=savedHz;
      w.setAttributes(lp);
    }
  }

  LiquidDock(MailActivity a) {
    super(a);
    app=a;
    dp=a.root.dp;
    slop=ViewConfiguration.get(a).getScaledTouchSlop();
    surface=new LiquidSurface(a.root);
    setOrientation(HORIZONTAL);
    setLayoutDirection(LAYOUT_DIRECTION_LTR);
    setGravity(Gravity.CENTER_VERTICAL);
    setBaselineAligned(false);
    setWillNotDraw(false);
    setClipChildren(false);
    setClipToPadding(false);
    setPadding(a.d(5),a.d(3),a.d(5),a.d(3));
    setElevation(dp*7);
    setOutlineProvider(new ViewOutlineProvider(){
      @Override public void getOutline(View v,Outline o){
        o.setRoundRect(0,0,v.getWidth(),v.getHeight(),v.getHeight()/2f);
        o.setAlpha(.44f);
      }
    });
    if(Build.VERSION.SDK_INT>=28){
      setOutlineAmbientShadowColor(0xff213964);
      setOutlineSpotShadowColor(0xff213964);
    }
    String[] ids={"inbox","star","archive","research"};
    for(int i=0;i<cells.length;i++){
      final int index=i;
      LinearLayout cell=cells[i]=a.add(this,a.column(),0,Screen.FULL,0,1);
      cell.setGravity(Gravity.CENTER);
      cell.setFocusable(true);
      cell.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
      cell.setContentDescription(NAMES[i]);
      cell.setAccessibilityDelegate(new AccessibilityDelegate(){
        @Override public void onInitializeAccessibilityNodeInfo(View v,AccessibilityNodeInfo info){
          super.onInitializeAccessibilityNodeInfo(v,info);
          info.setClassName(Button.class.getName());
          info.setSelected(v.isSelected());
        }
      });
      marks[i]=a.add(cell,new Symbol(a,ids[i],a.SOFT),24,24);
      captions[i]=a.add(cell,a.center(NAMES[i],11,a.SOFT,false),Screen.FULL,Screen.AUTO,1,0);
      captions[i].setSingleLine();
      marks[i].setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
      captions[i].setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
      cell.setOnClickListener(v -> activate(index));
    }
    travel=new Spring(545,.74f,.0009f,z->redraw());
    pressure=new Spring(900,.9f,.002f,z->redraw());
    presence=new Spring(560,.94f,.002f,z->redraw());
  }

  private boolean motion(){
    return app.root.motion && ValueAnimator.areAnimatorsEnabled() && isAttachedToWindow();
  }

  private float step(){
    return Math.max(1,(getWidth()-getPaddingLeft()-getPaddingRight())/(float)cells.length);
  }

  private float relative(float x){
    return (x-getPaddingLeft())/step()-.5f;
  }

  private int index(float x){
    return Math.min(cells.length-1,Math.max(0,Math.round(relative(x))));
  }

  private void redraw(){
    if (pressure==null || travel==null || presence==null) return;
    float p=pressure.value;
    for(int i=0;i<cells.length;i++){
      float weight=Math.max(0,1-Math.abs(i-travel.value))*presence.value;
      float scale=1+weight*(.052f-.092f*p);
      marks[i].setScaleX(scale);
      marks[i].setScaleY(scale-.048f*weight*p);
      marks[i].setTranslationY(dp*weight*(-.7f+1.9f*p));
      captions[i].setTranslationY(dp*weight*(.35f+.75f*p));
    }
    invalidate();
  }

  void palette(){
    int hot=pointer>=0 && !cancelled ? preview : chosen;
    for(int i=0;i<cells.length;i++){
      boolean focus=i==hot;
      int ink=focus ? (app.dark ? 0xffd7eeff:0xff054ac6) : (app.dark?0xffc4d2e9:0xff394c6a);
      marks[i].ink=ink;
      marks[i].invalidate();
      captions[i].setTextColor(ink);
      captions[i].setTypeface(focus ? strong:regular);
      cells[i].setSelected(i==chosen);
    }
    invalidate();
  }

  private void moveTo(int index,boolean animate){
    if(index>=0){
      if(presence.value<.01f || !animate) travel.snap(index);
      else {
        travel.tune(545,.74f);
        travel.to(index,true);
      }
    }
    presence.to(index<0?0:1,animate);
  }

  void select(int index){
    chosen=index;
    if(pointer<0 || cancelled){
      moveTo(index,initialized && motion());
      palette();
    }
    initialized=true;
  }

  private void activate(int i){
    if(lastTick!=i)app.tactile.tick(this,false);
    lastTick=-1;
    if(i==app.tabKeys.length) app.showResearch();
    else app.navigate(app.tabKeys[i]);
    select(app.requestedTab());
  }

  private void releasePressure(boolean cancel){
    pressure.tune(cancel?620:430,cancel?1f:.56f);
    pressure.to(0,motion());
  }

  private void cancelGesture(){
    cancelled=true;
    removeCallbacks(release);
    lastTick=-1;
    releasePressure(true);
    moveTo(chosen,motion());
    palette();
  }

  @Override public boolean onInterceptTouchEvent(MotionEvent event){return true;}

  @Override public boolean onTouchEvent(MotionEvent e){
    int action=e.getActionMasked();
    if(action==MotionEvent.ACTION_DOWN){
      if(!isEnabled())return false;
      removeCallbacks(release);
      boost();
      pointer=e.getPointerId(0);
      downTime=SystemClock.uptimeMillis();
      cancelled=dragging=false;
      lastTick=-1;
      start=touchX=e.getX();
      touchY=e.getY();
      preview=index(touchX);
      moveTo(preview,motion());
      pressure.tune(900,.9f);
      pressure.to(1,motion());
      palette();
      return true;
    }
    if(pointer<0)return false;
    int at=e.findPointerIndex(pointer);
    if(action==MotionEvent.ACTION_CANCEL || action==MotionEvent.ACTION_POINTER_DOWN || at<0){
      pointer=-1;
      cancelGesture();
      return true;
    }
    if(!cancelled && (action==MotionEvent.ACTION_MOVE || action==MotionEvent.ACTION_UP)){
      touchX=e.getX(at);touchY=e.getY(at);
      if(touchY < -slop*1.5f || touchY>getHeight()+slop*1.5f ||
          touchX< -slop*1.5f || touchX>getWidth()+slop*1.5f){
        cancelGesture();
      } else {
        if(Math.abs(touchX-start)>slop)dragging=true;
        if(dragging){
          int next=index(touchX);
          if(preview!=next && Math.abs(relative(touchX)-preview)>.54f){
            preview=next;
            lastTick=next;
            app.tactile.tick(this,true);
            palette();
          }
          travel.tune(2050,.94f);
          travel.to(Math.max(-.05f,Math.min(cells.length-1+.05f,relative(touchX))),motion());
        }
        invalidate();
      }
    }
    if(action==MotionEvent.ACTION_UP){
      pointer=-1;
      if(!cancelled){
        boost();
        if(dragging)preview=index(touchX);
        postDelayed(release,Math.max(0,60-(SystemClock.uptimeMillis()-downTime)));
        cells[preview].performClick();
      }
    }
    return true;
  }

  @Override protected void onDraw(Canvas c){
    super.onDraw(c);
    surface.draw(c,this,travel.value,travel.velocity,pressure.value,presence.value,touchX,touchY);
  }

  @Override protected void onAttachedToWindow(){
    super.onAttachedToWindow();
    app.root.dock=this;
  }

  @Override protected void onDetachedFromWindow(){
    finishBoost();
    if(app.root.dock==this)app.root.dock=null;
    removeCallbacks(release);
    pointer=-1;
    pressure.snap(0);
    travel.snap(Math.max(0,chosen));
    presence.snap(chosen<0?0:1);
    super.onDetachedFromWindow();
  }
}
