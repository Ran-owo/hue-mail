package io.localmail.huemail;
import java.util.Locale;

/** The actual dock and list spring constants, at three frame cadences and on rapid reversal. */
public final class DockProbe {
  static long now;
  static void run(int hz,float k,float ratio,float threshold,String kind,boolean reverse){
    now=1000000000L;
    Spring s=new Spring(k,ratio,threshold,p->{
      if(!Float.isFinite(p))throw new AssertionError("non-finite");
    },()->now);
    boolean page=kind.equals("page");
    float goal=page?0:2;
    s.snap(page?1:0);
    s.to(goal,true);
    float min=1,max=0;
    boolean turned=false;
    int f=0;
    for(; f<=hz && s.running(); f++){
      now=1_000_000_000L+Math.round(f*1e9/hz);
      if(reverse && !turned && f>=hz*.09){
        turned=true;
        goal=0;
        s.to(goal,true);
      }
      s.doFrame(now);
      if(s.value>max)max=s.value;
      if(s.value<min)min=s.value;
    }
    if(s.running() || s.value!=goal || s.velocity!=0 || min<-.14f || max>(page?1.01f:2.14f))
      throw new AssertionError("unstable "+kind+" "+min+" "+max);
    System.out.printf(Locale.ROOT,"%d,%s,%b,%.4f,%.4f,%.1f,PASS%n",hz,kind,reverse,min,max,(now-1e9)/1e6);
  }
  public static void main(String[] args){
    System.out.println("Hz,part,reverse,min,max,total_ms,settled");
    for(int hz:new int[]{60,120,144}){
      run(hz,545,.74f,.0009f,"dock",false);
      run(hz,545,.74f,.0009f,"dock",true);
      run(hz,2050,.94f,.0009f,"drag",true);
      run(hz,455,.82f,.001f,"page",false);
    }
  }
}
