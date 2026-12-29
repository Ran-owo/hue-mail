package android.view;
public final class Choreographer {
  public interface FrameCallback { void doFrame(long nanos); }
  private static final Choreographer INSTANCE = new Choreographer();
  public static Choreographer getInstance(){ return INSTANCE; }
  public void postFrameCallback(FrameCallback cb){}
  public void removeFrameCallback(FrameCallback cb){}
}
