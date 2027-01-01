package io.localmail.huemail;

import java.util.Locale;
import java.util.function.LongSupplier;

public final class SpringProbe {
  static final long START=1_000_000_000L;
  static long now=START;
  static boolean fixed;
  static void check(boolean ok,String msg) { if(!ok) throw new AssertionError(msg); }
  static Spring spring() throws Exception {
    Spring.Step step=v->check(Float.isFinite(v),"non-finite");
    try {
      Spring s=Spring.class.getDeclaredConstructor(float.class,float.class,float.class,Spring.Step.class,LongSupplier.class)
        .newInstance(620,.62f,.002f,step,(LongSupplier)()->now);
      fixed=true;
      return s;
    } catch(NoSuchMethodException original) {
      return new Spring(620,.62f,.002f,step);
    }
  }
  static long frame(int n,int hz) { return START+Math.round(n*1e9/hz); }
  static void event(Spring s,boolean down,boolean cancel) {
    s.press(down,cancel,true);
  }
  static float run(int hz,String gesture,int hold,boolean cancel,boolean repeat) throws Exception {
    now=START;
    Spring s=spring();
    event(s,true,false);
    int n=0;
    long up=START+hold*1_000_000L;
    for(int pass=0;pass<(repeat?2:1);pass++) {
      if(pass!=0){
        long downAgain=up+50_000_000L;
        while(frame(n,hz)<downAgain){ now=frame(n++,hz); s.doFrame(now); }
        now=downAgain; event(s,true,false); up=downAgain+hold*1_000_000L;
      }
      while(frame(n,hz)<up){ now=frame(n++,hz); s.doFrame(now); }
      now=up; event(s,false,cancel);
    }
    float pos=s.value, min=0;
    // At 250 ms all three rates have a display tick, even when input occurs between ticks.
    float at250=Float.NaN;
    while(s.running() && n<2*hz) {
      now=frame(n++,hz); s.doFrame(now);
      if(now==START+250_000_000L) at250=s.value;
      min=Math.min(min,s.value);
    }
    check(!s.running() && s.value==0 && s.velocity==0,"not settled");
    check(!cancel || min>=-0.0001f,"cancel overshoot");
    check(pos>.55f && pos<1.02f,"press depth");
    check(cancel || (min<-.06f && min>-.20f),"rebound");
    if(hold>=250) at250=Float.NaN;
    System.out.printf(Locale.ROOT,"%s,%d,%s,%d,%.4f,%.5f,%.5f,%.5f,%.1f,PASS%n",
      fixed?"patched":"original",hz,gesture,hold,1000.0/hz,pos,min,at250,(now-up)/1e6);
    return at250;
  }
  static void extra() throws Exception {
    now=START;Spring s=spring();int[] done={0};
    s.to(1,false);
    check(!s.running() && s.value==1 && s.velocity==0,"motion off");
    s.to(0,0,false,()->done[0]++);
    check(!s.running() && s.value==0 && done[0]==1,"immediate completion");
    s.to(1,0,true,()->done[0]++);
    s.doFrame(now-1000);
    if(fixed) check(s.value==0,"negative dt");
    for(int hz:new int[]{60,144,120,60}) {
      for(int i=0;i<5;i++) {now+=Math.round(1e9/hz);s.doFrame(now);}
    }
    s.to(0,0,true,()->done[0]+=10);
    now+=300_000_000L;
    s.doFrame(now);
    for(int i=0;i<300 && s.running();i++){now+=6_944_444L;s.doFrame(now);}
    check(done[0]==11 && !s.running() && s.value==0,"callback or recovery");
    s.to(1,0,true,()->done[0]++);s.stop();s.doFrame(now+20_000_000L);
    check(done[0]==11 && !s.running(),"stop");
    System.err.println("PASS: motion off, 60-144-120-60 switch, stall recovery, retarget, callback, stop");
  }
  public static void main(String[] args) throws Exception {
    System.out.println("build,Hz,gesture,hold_ms,period_ms,value_at_up,min_after_up,value_at_250ms,settle_ms,ends_at_0");
    float low=Float.POSITIVE_INFINITY,high=Float.NEGATIVE_INFINITY;
    for(int hz:new int[]{60,120,144}) {
      run(hz,"tap",60,false,false);
      float sample=run(hz,"press",100,false,false);
      low=Math.min(low,sample); high=Math.max(high,sample);
      run(hz,"long_hold",500,false,false);
      run(hz,"swipe_cancel",60,true,false);
      run(hz,"double_tap",60,false,true);
    }
    if(fixed) check(high-low<.001f,"unequal sample at 250 ms");
    extra();
  }
}
