package io.localmail.huemail;

import java.util.Locale;
// Keep the same touch timings, but shift the first refresh relative to the finger.
public final class PhaseProbe {
  static long now;
  public static void main(String[] args) {
    System.out.println("Hz,hold_ms,phases,min_at_release,max_at_release,span,settle_min_ms,settle_max_ms");
    for (int hz:new int[]{60,120,144}) {
      for (int ms:new int[]{60,100,500}) {
        float max=Float.NEGATIVE_INFINITY,min=Float.POSITIVE_INFINITY;
        double latest=0,earliest=Double.POSITIVE_INFINITY;
        for (int phase=0;phase<100;phase++) {
          long start=1_000_000_000L, up=start+ms*1_000_000L;
          now=start;
          Spring s=new Spring(900,.9f,.002f,v->{ if(!Float.isFinite(v))throw new AssertionError(); },()->now);
          s.press(true,false,true);
          int n=0;
          for(;;) {
            long frame=start+Math.round((n+phase/100.0)*1e9/hz);
            if(frame>=up) break;
            now=frame;s.doFrame(now);n++;
          }
          now=up;
          s.press(false,false,true);
          max=Math.max(s.value,max);min=Math.min(s.value,min);
          while(s.running() && n<hz*2) {
            now=start+Math.round((n+phase/100.0)*1e9/hz);
            s.doFrame(now);n++;
          }
          if(s.running() || s.value!=0 || s.velocity!=0) throw new AssertionError("stuck");
          latest=Math.max(latest,(now-up)/1e6);earliest=Math.min(earliest,(now-up)/1e6);
        }
        System.out.printf(Locale.ROOT,"%d,%d,100,%.7f,%.7f,%.7f,%.2f,%.2f%n",hz,ms,min,max,max-min,earliest,latest);
        if(max-min>.001f) throw new AssertionError("phase dependence");
      }
    }
  }
}
