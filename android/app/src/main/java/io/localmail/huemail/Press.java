package io.localmail.huemail;

import android.animation.ValueAnimator;
import android.os.SystemClock;
import android.view.*;

/** Short, finger-centred press with a single damped rebound. */
final class Press implements View.OnTouchListener {
  private final View view;
  private final boolean row;
  private final float density;
  private final int slop;
  private long started;
  private final Spring spring = new Spring(620, .62f, .002f, this::set);
  private float sx, sy;
  private boolean holding;
  private final Runnable release = () -> animate(0, false);

  Press(View v, boolean line) {
    view = v;
    row = line;
    density = v.getResources().getDisplayMetrics().density;
    slop = ViewConfiguration.get(v.getContext()).getScaledTouchSlop();
  }

  void set(float value) {
    boolean wide = view.getWidth() > view.getHeight() * 2;
    float hor = row ? .012f : wide ? .027f : .075f;
    float vert = row ? .033f : wide ? .080f : .105f;
    view.setScaleX(1 - value * hor);
    view.setScaleY(1 - value * vert);
    view.setTranslationY(density * value * (row ? .85f : 1.45f));
    view.setTranslationZ(-Math.min(view.getElevation(), density * 3f) * value);
    if (view.getBackground() != null)
      view.getBackground().setLevel(Math.max(0, Math.round(10000 * value)));
  }

  void animate(float end, boolean cancel) {
    if (!ValueAnimator.areAnimatorsEnabled()) {
      spring.snap(0);
      return;
    }
    if (end > 0) spring.tune(900, .9f);
    else if (cancel) spring.tune(620, 1f);
    else spring.tune(430, .56f);
    spring.to(end, true);
  }

  void reset() {
    holding = false;
    view.removeCallbacks(release);
    spring.snap(0);
  }

  @Override
  public boolean onTouch(View v, MotionEvent event) {
    int action = event.getActionMasked();
    if (action == MotionEvent.ACTION_DOWN) {
      v.removeCallbacks(release);
      started = SystemClock.uptimeMillis();
      holding = true;
      sx = event.getX();
      sy = event.getY();
      v.setPivotX(v.getWidth() * .5f + (sx - v.getWidth() * .5f) * (row ? .24f : .42f));
      v.setPivotY(v.getHeight() * .55f);
      if (v.getBackground() != null) v.getBackground().setHotspot(sx, sy);
      animate(1, false);
    } else if (holding
        && (action == MotionEvent.ACTION_CANCEL
            || action == MotionEvent.ACTION_MOVE
                && (Math.abs(sx - event.getX()) > slop * 1.8f
                    || Math.abs(sy - event.getY()) > slop * 1.8f))) {
      holding = false;
      animate(0, true);
    } else if (holding && action==MotionEvent.ACTION_MOVE && v.getBackground()!=null) {
      v.getBackground().setHotspot(event.getX(),event.getY());
    } else if (holding && action == MotionEvent.ACTION_UP) {
      holding = false;
      if (!row && v.getContext() instanceof Screen) ((Screen) v.getContext()).tactile.tick(v, false);
      v.postDelayed(release, Math.max(0, 60 - (SystemClock.uptimeMillis() - started)));
    }
    return false;
  }
}
